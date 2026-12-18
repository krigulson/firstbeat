/**
 * RoomEngine facade (contract: ./contract.ts).
 *
 * Atomicity: state-changing `handle()` / `tick()` calls run on a draft copy of the state and commit
 * it only when the call succeeds, so a rejected command (or an unexpected internal error) never
 * leaves a partial change.
 *
 * Cost: no call serializes or compares the whole state. BUZZ — the only high-rate client command —
 * is decided read-only on the committed state (buzz.ts); only a winning buzz takes the draft path,
 * and a refused press at most swaps the buzzer's bounded bookkeeping in place. `tick()` copies the
 * state only when a deadline is actually due. The version bumps on every committed change; handlers
 * flag no-ops (`ctx.noop`), which keep the committed state and version.
 *
 * Restart safety: an engine created by `restoreRoomEngine` is "awaiting recovery" until
 * RECOVER_AFTER_RESTART succeeds: `tick()` is a no-op, `nextDeadline()` is null and every other
 * command is refused (INVALID_PHASE, message RECOVERY_PENDING), so nothing can fast-forward through
 * the downtime or resolve the interrupted round as a side effect.
 */
import {
  GAME_PHASES,
  resolveTiming,
  type PrivatePlayerState,
  type PublicRoomState,
  type RevealAttempt,
  type RevealInfo,
  type SpectatorState,
  type Track,
} from '@firstbeat/shared'
import { decideBuzz } from './buzz'
import { dispatch, type Rejection } from './commands'
import type {
  CreateRoomEngine,
  EngineCommand,
  EngineEffect,
  EngineResult,
  EngineSnapshot,
  RestoreRoomEngine,
  RoomEngine,
} from './contract'
import { EngineError, type Ctx, type EngineDeps } from './context'
import { SNAPSHOT_SCHEMA_VERSION, type AttemptRecord, type EngineState } from './model'
import { findPlayer } from './players'
import { earliestDeadline, pendingDeadlines, processDeadline, processingFloor, type PendingDeadline } from './timers'
import { isRoundPhase } from './transitions'
import { buildPrivateState, buildPublicState, buildSpectatorState } from './views'

/** Upper bound of deadlines processed in one tick (each round needs ~10). */
const MAX_CASCADE = 10_000

/** Deep copy of plain JSON data (much cheaper than a stringify/parse round trip). */
function cloneJson<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item: unknown) => cloneJson(item)) as T
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value)) out[key] = cloneJson((value as Record<string, unknown>)[key])
  return out as T
}

function cloneState(state: EngineState): EngineState {
  return cloneJson(state)
}

function errorOf(rejection: Rejection): { code: Rejection['code']; message?: string } {
  return rejection.message == null ? { code: rejection.code } : { code: rejection.code, message: rejection.message }
}

/** Changes whenever processing a deadline made progress (guards against a deadline that never clears). */
function progressKey(s: EngineState, d: PendingDeadline): string {
  const r = s.round
  return [
    d.kind,
    d.at,
    s.phase,
    s.phaseStartedAt,
    s.deadline,
    s.suspension?.kind,
    s.suspension?.reason,
    s.hostId,
    r?.number,
    r?.djId,
    r?.djGraceHandledFor,
    r?.track?.id,
    r?.awaitingAutoTrack,
    r?.attempts.length,
    r?.attempts.at(-1)?.status,
  ].join('|')
}

class RoomEngineImpl implements RoomEngine {
  private state: EngineState

  constructor(
    state: EngineState,
    private readonly deps: EngineDeps,
    /** Restored from a snapshot and RECOVER_AFTER_RESTART has not run yet. */
    private awaitingRecovery = false,
  ) {
    this.state = state
  }

  get roomId(): string {
    return this.state.roomId
  }

  get code(): string {
    return this.state.code
  }

  handle(command: EngineCommand, now: number): EngineResult {
    if (this.awaitingRecovery && command.type !== 'RECOVER_AFTER_RESTART') {
      return { ok: false, error: { code: 'INVALID_PHASE', message: 'RECOVERY_PENDING' } }
    }
    if (command.type === 'BUZZ') {
      // Read-only fast path: junk presses never copy (or grow) the state.
      const decision = decideBuzz(this.state, command, now)
      switch (decision.kind) {
        case 'reject':
          return { ok: false, error: errorOf(decision.rejection) }
        case 'won':
          return { ok: true, effects: [], outcome: { buzz: { accepted: true, winnerId: decision.winnerId } } }
        case 'record':
          // Refused; only the buzzer's bounded bookkeeping changes (not observable, no version bump).
          this.state.round!.buzzer = decision.buzzer
          return { ok: false, error: errorOf(decision.rejection) }
        case 'accept':
          break // a winning buzz changes the round: run it as a transaction below
      }
    }
    const ctx: Ctx = { s: cloneState(this.state), deps: this.deps, effects: [] }
    try {
      const rejected = dispatch(ctx, command, now)
      if (rejected) {
        // Refused, but the buzzer ledger (idempotency / rate limit) is kept. Not observable.
        ctx.s.version = this.state.version
        this.state = ctx.s
        return { ok: false, error: errorOf(rejected.reject) }
      }
      if (!ctx.noop) {
        ctx.s.version = this.state.version + 1
        this.state = ctx.s
      }
      if (command.type === 'RECOVER_AFTER_RESTART') this.awaitingRecovery = false
      return ctx.outcome ? { ok: true, effects: ctx.effects, outcome: ctx.outcome } : { ok: true, effects: ctx.effects }
    } catch (error) {
      if (error instanceof EngineError) {
        const message = error.message === error.code ? undefined : error.message
        return { ok: false, error: message ? { code: error.code, message } : { code: error.code } }
      }
      // Never leak internals to clients; the server logs the code (the state is untouched).
      return { ok: false, error: { code: 'INTERNAL' } }
    }
  }

  tick(now: number): EngineEffect[] {
    if (this.awaitingRecovery) return []
    const first = earliestDeadline(pendingDeadlines(this.state, this.deps.timing))
    if (!first || first.at > now) return []
    const ctx: Ctx = { s: cloneState(this.state), deps: this.deps, effects: [] }
    let last: string | null = null
    for (let i = 0; i < MAX_CASCADE; i++) {
      const next = earliestDeadline(pendingDeadlines(ctx.s, this.deps.timing))
      if (!next || next.at > now) break
      const key = progressKey(ctx.s, next)
      if (key === last) throw new Error(`Deadline ${next.kind}@${next.at} made no progress`)
      last = key
      // Each deadline runs at its scheduled time, but never before the current phase / suspension
      // started (no back-dated cascades from grace periods that became actionable later).
      const at = Math.min(now, Math.max(next.at, processingFloor(ctx.s)))
      processDeadline(ctx, { kind: next.kind, at })
    }
    ctx.s.version = this.state.version + 1
    this.state = ctx.s
    return ctx.effects
  }

  nextDeadline(): number | null {
    if (this.awaitingRecovery) return null
    return earliestDeadline(pendingDeadlines(this.state, this.deps.timing))?.at ?? null
  }

  version(): number {
    return this.state.version
  }

  getPublicState(now: number): PublicRoomState {
    return buildPublicState(this.state, now)
  }

  getPrivateState(playerId: string, now: number): PrivatePlayerState {
    return buildPrivateState(this.state, playerId, now)
  }

  getSpectatorState(spectatorId: string): SpectatorState {
    return buildSpectatorState(this.state, spectatorId)
  }

  hasPlayer(playerId: string): boolean {
    return !!findPlayer(this.state, playerId)
  }

  isHost(playerId: string): boolean {
    return this.state.hostId === playerId && this.hasPlayer(playerId)
  }

  currentDjId(): string | null {
    const round = this.state.round
    return round && isRoundPhase(this.state.phase) ? round.djId : null
  }

  playedTrackIds(): string[] {
    return [...(this.state.game?.playedTrackIds ?? [])]
  }

  currentTrack(): Track | null {
    const track = this.state.round?.track
    return track ? (JSON.parse(JSON.stringify(track)) as Track) : null
  }

  currentSuggestions(): Track[] {
    return JSON.parse(JSON.stringify(this.state.round?.suggestions ?? [])) as Track[]
  }

  snapshot(): EngineSnapshot {
    return { schemaVersion: SNAPSHOT_SCHEMA_VERSION, data: JSON.parse(JSON.stringify(this.state)) as EngineState }
  }
}

export const createRoomEngine: CreateRoomEngine = (options) => {
  const { hostPlayer, now } = options
  const state: EngineState = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    roomId: options.roomId,
    code: options.code,
    version: 1,
    settings: JSON.parse(JSON.stringify(options.settings)) as EngineState['settings'],
    phase: 'LOBBY',
    phaseStartedAt: now,
    deadline: null,
    suspension: null,
    players: [
      {
        id: hostPlayer.id,
        name: hostPlayer.name,
        avatar: { ...hostPlayer.avatar },
        seat: 0,
        connected: true,
        disconnectedAt: null,
        score: 0,
        streak: 0,
        latencyMs: null,
        joinedAt: now,
      },
    ],
    nextSeat: 1,
    hostId: hostPlayer.id,
    spectators: [],
    playbackControllerId: null,
    providerStatus: 'not_ready',
    gameNumber: 0,
    game: null,
    round: null,
    previousRanks: {},
    results: null,
    clipHistory: {},
  }
  return new RoomEngineImpl(state, { rng: options.rng, newId: options.newId, timing: resolveTiming(options.timing) })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Structural sanity check of persisted data (the snapshot is produced by this engine). */
function assertEngineState(data: unknown): asserts data is EngineState {
  if (!isRecord(data)) throw new Error('INVALID_SNAPSHOT: data is not an object')
  const phases: readonly string[] = GAME_PHASES
  const ok =
    data.schemaVersion === SNAPSHOT_SCHEMA_VERSION &&
    typeof data.roomId === 'string' &&
    typeof data.code === 'string' &&
    typeof data.version === 'number' &&
    typeof data.phase === 'string' &&
    phases.includes(data.phase) &&
    data.phase !== 'PAUSED' &&
    data.phase !== 'RECOVERING' &&
    Array.isArray(data.players) &&
    Array.isArray(data.spectators) &&
    typeof data.hostId === 'string' &&
    isRecord(data.settings) &&
    (data.round === null || isRecord(data.round)) &&
    (data.suspension === null || isRecord(data.suspension))
  if (!ok) throw new Error('INVALID_SNAPSHOT: unexpected shape')
}

/** Fills fields added after a snapshot was written (additive, same schemaVersion). */
function normalizeState(s: EngineState): void {
  const settings = s.settings as Partial<EngineState['settings']>
  settings.answerStyle ??= 'type'
  if (s.game) (s.game as Partial<NonNullable<EngineState['game']>>).songs ??= []
  for (const p of s.players as Array<Partial<EngineState['players'][number]>>) p.streak ??= 0
  const round = s.round as (Partial<EngineState['round']> & Record<string, unknown>) | null
  if (!round) return
  round.suggestionsRequestId ??= null
  round.autoTrackRequestId ??= null
  round.pendingAutoReply ??= null
  round.fact ??= null
  round.answerOptions ??= null
  const playback = round.playback as unknown as Record<string, unknown> | undefined
  if (playback) playback.playingOn ??= false
  for (const attempt of (round.attempts ?? []) as Array<Partial<AttemptRecord>>) attempt.voteCandidates ??= []
  const reveal = round.reveal as (Partial<RevealInfo> & Record<string, unknown>) | null | undefined
  if (reveal) {
    reveal.votes ??= []
    reveal.fact ??= null
    for (const [i, a] of (reveal.attempts ?? []).entries()) {
      const partial = a as Partial<RevealAttempt>
      partial.attemptId ??= round.attempts?.[i]?.attemptId ?? `restored-${i}`
    }
  }
  const buzzer = round.buzzer as unknown as Record<string, unknown> | undefined
  if (buzzer) {
    // Older snapshots kept an unbounded ledger keyed by buzzId: drop it (bookkeeping only).
    const ledger = buzzer.ledger
    if (!isRecord(ledger) || Object.values(ledger).some((entries) => !Array.isArray(entries))) buzzer.ledger = {}
    if (!Array.isArray(buzzer.winners)) buzzer.winners = []
  }
}

/**
 * Restores a persisted room after a server restart. The engine waits for RECOVER_AFTER_RESTART
 * (tick() no-op, nextDeadline() null, other commands refused) — see the facade comment.
 */
export const restoreRoomEngine: RestoreRoomEngine = (snapshot, deps) => {
  if (snapshot.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    throw new Error(`INVALID_SNAPSHOT: unsupported schemaVersion ${snapshot.schemaVersion}`)
  }
  const data: unknown = JSON.parse(JSON.stringify(snapshot.data))
  assertEngineState(data)
  normalizeState(data)
  // A closed room has nothing to recover (it keeps answering ROOM_CLOSED).
  const awaitingRecovery = data.phase !== 'ABORTED'
  return new RoomEngineImpl(data, { rng: deps.rng, newId: deps.newId, timing: resolveTiming(deps.timing) }, awaitingRecovery)
}
