import type {
  EngineCommand,
  EngineEffect,
  EngineResult,
  EngineSnapshot,
  RoomEngine,
  RoomEngineOptions,
} from '@firstbeat/game-engine'
import type {
  AvatarSpec,
  ErrorCode,
  GamePhase,
  PrivatePlayerState,
  PublicRoomState,
  RoomSettings,
  SpectatorState,
  Track,
} from '@firstbeat/shared'
import { applySettingsPatch } from '@firstbeat/shared'
import type { EngineFactory } from '../../src/rooms/types'

interface FakePlayer {
  id: string
  name: string
  avatar: AvatarSpec
  connected: boolean
  seat: number
  latencyMs: number | null
  score: number
}

interface FakeBuzzOutcome {
  accepted: boolean
  winnerId: string | null
  code?: ErrorCode
  message?: string
}

interface FakeData {
  roomId: string
  code: string
  settings: RoomSettings
  players: FakePlayer[]
  spectators: Array<{ id: string; connected: boolean }>
  hostId: string
  phase: GamePhase
  version: number
  /** The CURRENT buzz window (opening a new one, e.g. a steal, replaces it). */
  window: { id: string; open: boolean; winner: string | null } | null
  /** Idempotency ledger `${playerId}:${buzzId}` → first outcome (like the buzzer engine). */
  buzzLedger: Record<string, FakeBuzzOutcome>
  /** Winners of replaced windows (a press for an old window that had a winner names it). */
  pastWindowWinners: Record<string, string | null>
  deadline: number | null
  seat: number
}

/** One engine call, in order (lets tests assert that no tick ran before a command). */
export interface FakeEngineCall {
  kind: 'handle' | 'tick'
  type: string | null
  now: number
  /** Phase the engine was in when the call started. */
  phase: GamePhase
}

/**
 * Minimal RoomEngine used to test the server's transport, session and runtime layers
 * independently of the real game engine. It implements membership, host checks, settings,
 * a test-controlled buzz window and a single test-controlled deadline.
 */
export class FakeEngine implements RoomEngine {
  readonly commands: EngineCommand[] = []
  readonly calls: FakeEngineCall[] = []
  /** Effects returned by the next successful PROVIDER_STATUS (lets tests inject effects). */
  readonly queuedEffects: EngineEffect[] = []
  /** Pending async request ids (REQUEST_SUGGESTIONS / REQUEST_AUTO_TRACK) the engine accepts replies for. */
  readonly pendingRequestIds = new Set<string>()
  /** Next handle() returns this error instead of running the command. */
  failNext: { code: ErrorCode; message?: string } | null = null
  private d: FakeData

  constructor(data: FakeData) {
    this.d = data
  }

  static create(options: RoomEngineOptions): FakeEngine {
    return new FakeEngine({
      roomId: options.roomId,
      code: options.code,
      settings: options.settings,
      players: [{ ...options.hostPlayer, connected: false, seat: 0, latencyMs: null, score: 0 }],
      spectators: [],
      hostId: options.hostPlayer.id,
      phase: 'LOBBY',
      version: 1,
      window: null,
      buzzLedger: {},
      pastWindowWinners: {},
      deadline: null,
      seat: 1,
    })
  }

  get roomId(): string {
    return this.d.roomId
  }

  get code(): string {
    return this.d.code
  }

  // ── test controls ──
  /** Opens a new buzz window (replacing the current one, like a steal window). */
  openBuzzWindow(id: string, phase: GamePhase = 'LISTENING'): void {
    if (this.d.window) this.d.pastWindowWinners[this.d.window.id] = this.d.window.winner
    this.d.window = { id, open: true, winner: null }
    this.d.phase = phase
    this.d.version++
  }

  setPhase(phase: GamePhase): void {
    this.d.phase = phase
    this.d.version++
  }

  get phase(): GamePhase {
    return this.d.phase
  }

  setDeadline(at: number | null): void {
    this.d.deadline = at
  }

  handle(command: EngineCommand, now: number): EngineResult {
    this.calls.push({ kind: 'handle', type: command.type, now, phase: this.d.phase })
    this.commands.push(command)
    if (this.failNext) {
      const error = this.failNext
      this.failNext = null
      return { ok: false, error }
    }
    const fail = (code: ErrorCode, message?: string): EngineResult => ({
      ok: false,
      error: message ? { code, message } : { code },
    })
    const ok = (effects: EngineEffect[] = [], outcome?: { buzz: { accepted: boolean; winnerId: string | null } }): EngineResult => {
      this.d.version++
      return outcome ? { ok: true, effects, outcome } : { ok: true, effects }
    }
    const player = (id: string) => this.d.players.find((p) => p.id === id)
    switch (command.type) {
      case 'PLAYER_JOIN':
        this.d.players.push({ ...command.player, connected: false, seat: this.d.seat++, latencyMs: null, score: 0 })
        return ok([{ type: 'EVENT', event: { type: 'player_joined', playerId: command.player.id } }])
      case 'PLAYER_CONNECTION': {
        const p = player(command.playerId)
        if (!p) return fail('PLAYER_NOT_FOUND')
        p.connected = command.connected
        return ok()
      }
      case 'SPECTATOR_CONNECTION': {
        const s = this.d.spectators.find((x) => x.id === command.spectatorId)
        if (s) s.connected = command.connected
        else this.d.spectators.push({ id: command.spectatorId, connected: command.connected })
        return ok()
      }
      case 'SPECTATOR_LEAVE': {
        if (!this.d.spectators.some((x) => x.id === command.spectatorId)) return fail('PLAYER_NOT_FOUND')
        this.d.spectators = this.d.spectators.filter((x) => x.id !== command.spectatorId)
        return ok()
      }
      case 'KICK_SPECTATOR': {
        if (command.by !== this.d.hostId) return fail('NOT_HOST')
        if (!this.d.spectators.some((x) => x.id === command.spectatorId)) return fail('PLAYER_NOT_FOUND')
        this.d.spectators = this.d.spectators.filter((x) => x.id !== command.spectatorId)
        return ok([{ type: 'PARTICIPANT_REMOVED', playerId: command.spectatorId, reason: 'kicked', participantKind: 'spectator' }])
      }
      case 'PLAYER_LATENCY': {
        const p = player(command.playerId)
        if (!p) return fail('PLAYER_NOT_FOUND')
        p.latencyMs = command.latencyMs
        return ok()
      }
      case 'PLAYER_UPDATE_PROFILE': {
        const p = player(command.playerId)
        if (!p) return fail('PLAYER_NOT_FOUND')
        p.name = command.name
        p.avatar = command.avatar
        return ok()
      }
      case 'PLAYER_LEAVE':
      case 'KICK': {
        if (command.type === 'KICK' && command.by !== this.d.hostId) return fail('NOT_HOST')
        const id = command.playerId
        if (!player(id)) return fail('PLAYER_NOT_FOUND')
        this.d.players = this.d.players.filter((p) => p.id !== id)
        const reason = command.type === 'KICK' ? 'kicked' : 'left'
        const effects: EngineEffect[] = [
          { type: 'EVENT', event: { type: 'player_left', playerId: id, reason } },
          { type: 'PARTICIPANT_REMOVED', playerId: id, reason },
        ]
        if (this.d.players.length === 0) {
          this.d.phase = 'ABORTED'
          effects.push({ type: 'ROOM_EMPTY' })
        } else if (this.d.hostId === id) {
          this.d.hostId = this.d.players[0]!.id
        }
        return ok(effects)
      }
      case 'UPDATE_SETTINGS': {
        if (command.by !== this.d.hostId) return fail('NOT_HOST')
        const next = applySettingsPatch(this.d.settings, command.patch)
        if (!next) return fail('INVALID_SETTINGS')
        this.d.settings = next
        return ok()
      }
      case 'TRANSFER_HOST':
        if (command.by !== this.d.hostId) return fail('NOT_HOST')
        if (!player(command.playerId)) return fail('PLAYER_NOT_FOUND')
        this.d.hostId = command.playerId
        return ok()
      case 'BUZZ': {
        // Mirrors the real engine: idempotent per (player, buzzId); presses for a replaced window
        // are stale (BUZZER_CLOSED); a locked window names its winner; `outcome.buzz` on success.
        const key = `${command.playerId}:${command.buzzId}`
        const previous = this.d.buzzLedger[key]
        if (previous) {
          if (previous.accepted) return { ok: true, effects: [], outcome: { buzz: { accepted: true, winnerId: previous.winnerId } } }
          return fail(previous.code ?? 'BUZZER_CLOSED', previous.message)
        }
        const w = this.d.window
        const reject = (code: ErrorCode, message?: string): EngineResult => {
          this.d.buzzLedger[key] = { accepted: false, winnerId: w?.winner ?? null, code, ...(message ? { message } : {}) }
          return fail(code, message)
        }
        if (!w || w.id !== command.windowId) {
          const pastWinner = this.d.pastWindowWinners[command.windowId]
          if (pastWinner) return reject('BUZZER_LOCKED', `winner:${pastWinner}`)
          return reject('BUZZER_CLOSED', 'STALE_WINDOW')
        }
        if (w.winner) return reject('BUZZER_LOCKED', `winner:${w.winner}`)
        if (!w.open) return reject('BUZZER_CLOSED', 'CLOSED')
        w.winner = command.playerId
        w.open = false
        this.d.phase = 'BUZZ_LOCKED'
        this.d.buzzLedger[key] = { accepted: true, winnerId: command.playerId }
        return ok(
          [{ type: 'EVENT', event: { type: 'buzz_accepted', playerId: command.playerId, reactionMs: 10, roundNumber: 1 } }],
          { buzz: { accepted: true, winnerId: command.playerId } },
        )
      }
      case 'PROVIDER_STATUS':
        return ok(this.queuedEffects.splice(0))
      case 'SET_SUGGESTIONS':
        if (!command.requestId || !this.pendingRequestIds.delete(command.requestId)) return fail('STALE')
        return ok()
      case 'SELECT_TRACK':
        if (!command.requestId || !this.pendingRequestIds.delete(command.requestId)) return fail('STALE')
        return ok()
      case 'RECOVER_AFTER_RESTART':
        // Like the real engine: an aborted room has nothing to recover.
        if (this.d.phase === 'ABORTED') return fail('ROOM_CLOSED')
        // Contract: everyone offline; deadlines that elapsed during the downtime are discarded.
        for (const p of this.d.players) p.connected = false
        for (const sp of this.d.spectators) sp.connected = false
        this.d.deadline = null
        this.d.phase = this.d.phase === 'LOBBY' ? 'LOBBY' : 'RECOVERING'
        return ok()
      case 'SKIP_ROUND':
        if (command.by === 'system') {
          if (!command.requestId || !this.pendingRequestIds.delete(command.requestId)) return fail('STALE')
          return ok()
        }
        if (command.by !== this.d.hostId) return fail('NOT_HOST')
        return fail('INVALID_PHASE')
      case 'START_GAME':
      case 'PAUSE':
      case 'RESUME':
      case 'END_GAME':
      case 'PLAY_AGAIN':
      case 'RETURN_TO_LOBBY':
      case 'SET_PLAYBACK_CONTROLLER':
        if (command.by !== this.d.hostId) return fail('NOT_HOST')
        return fail('INVALID_PHASE')
      default:
        return fail('INVALID_PHASE')
    }
  }

  tick(now: number): EngineEffect[] {
    this.calls.push({ kind: 'tick', type: null, now, phase: this.d.phase })
    if (this.d.deadline !== null && now >= this.d.deadline) {
      this.d.deadline = null
      this.d.phase = 'TRACK_REVEAL'
      this.d.version++
      return [{ type: 'EVENT', event: { type: 'round_revealed', roundNumber: 1 } }]
    }
    return []
  }

  nextDeadline(): number | null {
    return this.d.deadline
  }

  version(): number {
    return this.d.version
  }

  getPublicState(now: number): PublicRoomState {
    const w = this.d.window
    return {
      version: this.d.version,
      serverNow: now,
      roomId: this.d.roomId,
      code: this.d.code,
      phase: this.d.phase,
      suspendedPhase: null,
      recoveryReason: this.d.phase === 'RECOVERING' ? 'server_restart' : null,
      phaseStartedAt: now,
      deadline: this.d.deadline,
      settings: this.d.settings,
      players: this.d.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isHost: p.id === this.d.hostId,
        isDj: false,
        connected: p.connected,
        score: p.score,
        seat: p.seat,
        latencyMs: p.latencyMs,
        streak: 0,
      })),
      hostId: this.d.hostId,
      spectatorCount: this.d.spectators.filter((s) => s.connected).length,
      spectators: this.d.spectators.map((s) => ({ id: s.id, connected: s.connected })),
      playbackSetup: { mode: this.d.settings.playbackMode, controller: null, status: 'ready', isRealAudio: false },
      gameNumber: 0,
      totalRounds: this.d.settings.rounds,
      round: w
        ? {
            number: 1,
            djId: this.d.hostId,
            categoryIds: this.d.settings.categoryIds,
            criteria: [],
            trackSelected: true,
            autoSelected: false,
            clipDurationMs: 10_000,
            playback: { mode: 'demo', status: 'playing', positionMs: 0, updatedAt: now, isRealAudio: false, errorCode: null },
            buzzer: { open: w.open, windowId: w.id, eligiblePlayerIds: [], closesAt: null },
            activeBuzz: w.winner ? { playerId: w.winner, acceptedAt: now, reactionMs: 10 } : null,
            answeringPlayerId: w.winner,
            attempts: [],
            reveal: null,
          }
        : null,
      previousRanks: {},
      results: null,
      canStart: { ok: false, blockers: ['NOT_ENOUGH_PLAYERS'] },
    }
  }

  getPrivateState(playerId: string): PrivatePlayerState {
    if (!this.hasPlayer(playerId)) throw new Error('no such player')
    return {
      version: this.d.version,
      playerId,
      isHost: playerId === this.d.hostId,
      isDj: false,
      isPlaybackController: false,
      canBuzz: this.d.window?.open ?? false,
      buzzBlockedReason: null,
      dj: null,
      answer: null,
      myAttempts: [],
      disputable: [],
    }
  }

  getSpectatorState(spectatorId: string): SpectatorState {
    return { spectatorId, isPlaybackController: false }
  }

  hasPlayer(playerId: string): boolean {
    return this.d.players.some((p) => p.id === playerId)
  }

  isHost(playerId: string): boolean {
    return this.d.hostId === playerId
  }

  currentDjId(): string | null {
    return null
  }

  playedTrackIds(): string[] {
    return []
  }

  currentTrack(): Track | null {
    return null
  }

  currentSuggestions(): Track[] {
    return []
  }

  snapshot(): EngineSnapshot {
    return { schemaVersion: 1, data: structuredClone(this.d) }
  }
}

export interface FakeEngineFactory extends EngineFactory {
  engines: Map<string, FakeEngine>
}

export function createFakeEngineFactory(): FakeEngineFactory {
  const engines = new Map<string, FakeEngine>()
  return {
    engines,
    create: (options) => {
      const engine = FakeEngine.create(options)
      engines.set(engine.roomId, engine)
      return engine
    },
    restore: (snapshot) => {
      const engine = new FakeEngine(structuredClone(snapshot.data) as FakeData)
      engines.set(engine.roomId, engine)
      return engine
    },
  }
}
