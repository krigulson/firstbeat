/**
 * RoomEngine facade (contract: ./contract.ts).
 *
 * Atomicity: `handle()` and `tick()` run on a deep copy of the state and commit it only when the
 * call succeeds, so a rejected command (or an unexpected internal error) never leaves a partial
 * change. The version bumps only when the committed state actually differs.
 */
import {
  GAME_PHASES,
  resolveTiming,
  type PrivatePlayerState,
  type PublicRoomState,
  type SpectatorState,
  type Track,
} from '@firstbeat/shared'
import { dispatch } from './commands'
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
import { SNAPSHOT_SCHEMA_VERSION, type EngineState } from './model'
import { findPlayer } from './players'
import { earliestDeadline, pendingDeadlines, processDeadline } from './timers'
import { isRoundPhase } from './transitions'
import { buildPrivateState, buildPublicState, buildSpectatorState } from './views'

/** Upper bound of deadlines processed in one tick (each round needs ~10). */
const MAX_CASCADE = 10_000

function cloneState(state: EngineState): EngineState {
  return JSON.parse(JSON.stringify(state)) as EngineState
}

class RoomEngineImpl implements RoomEngine {
  private state: EngineState

  constructor(
    state: EngineState,
    private readonly deps: EngineDeps,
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
    const before = JSON.stringify(this.state)
    const ctx: Ctx = { s: JSON.parse(before) as EngineState, deps: this.deps, effects: [] }
    try {
      const outcome = dispatch(ctx, command, now)
      if (outcome) {
        // Refused, but the buzzer ledger (idempotency / rate limit) is kept. Not observable.
        ctx.s.version = this.state.version
        this.state = ctx.s
        return { ok: false, error: { ...outcome.reject } }
      }
      this.commit(ctx.s, before)
      return { ok: true, effects: ctx.effects }
    } catch (error) {
      if (error instanceof EngineError) {
        const message = error.message === error.code ? undefined : error.message
        return { ok: false, error: message ? { code: error.code, message } : { code: error.code } }
      }
      return { ok: false, error: { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) } }
    }
  }

  tick(now: number): EngineEffect[] {
    const before = JSON.stringify(this.state)
    const ctx: Ctx = { s: JSON.parse(before) as EngineState, deps: this.deps, effects: [] }
    let last: string | null = null
    for (let i = 0; i < MAX_CASCADE; i++) {
      const next = earliestDeadline(pendingDeadlines(ctx.s, this.deps.timing))
      if (!next || next.at > now) break
      const key = `${next.kind}@${next.at}:${JSON.stringify(ctx.s)}`
      if (key === last) throw new Error(`Deadline ${next.kind}@${next.at} made no progress`)
      last = key
      processDeadline(ctx, next)
    }
    this.commit(ctx.s, before)
    return ctx.effects
  }

  private commit(next: EngineState, before: string): void {
    next.version = this.state.version
    if (JSON.stringify(next) !== before) next.version += 1
    this.state = next
  }

  nextDeadline(): number | null {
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
    return { schemaVersion: SNAPSHOT_SCHEMA_VERSION, data: cloneState(this.state) }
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

export const restoreRoomEngine: RestoreRoomEngine = (snapshot, deps) => {
  if (snapshot.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
    throw new Error(`INVALID_SNAPSHOT: unsupported schemaVersion ${snapshot.schemaVersion}`)
  }
  const data: unknown = JSON.parse(JSON.stringify(snapshot.data))
  assertEngineState(data)
  return new RoomEngineImpl(data, { rng: deps.rng, newId: deps.newId, timing: resolveTiming(deps.timing) })
}
