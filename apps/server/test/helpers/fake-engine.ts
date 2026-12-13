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

interface FakeData {
  roomId: string
  code: string
  settings: RoomSettings
  players: FakePlayer[]
  spectators: Array<{ id: string; connected: boolean }>
  hostId: string
  phase: GamePhase
  version: number
  window: { id: string; open: boolean; winner: string | null } | null
  deadline: number | null
  seat: number
}

/**
 * Minimal RoomEngine used to test the server's transport, session and runtime layers
 * independently of the real game engine. It implements membership, host checks, settings,
 * a test-controlled buzz window and a single test-controlled deadline.
 */
export class FakeEngine implements RoomEngine {
  readonly commands: EngineCommand[] = []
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
  openBuzzWindow(id: string): void {
    this.d.window = { id, open: true, winner: null }
    this.d.phase = 'LISTENING'
    this.d.version++
  }

  setDeadline(at: number | null): void {
    this.d.deadline = at
  }

  handle(command: EngineCommand, _now: number): EngineResult {
    this.commands.push(command)
    const fail = (code: ErrorCode): EngineResult => ({ ok: false, error: { code } })
    const ok = (effects: EngineEffect[] = []): EngineResult => {
      this.d.version++
      return { ok: true, effects }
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
        const w = this.d.window
        if (!w || w.id !== command.windowId) return fail('BUZZER_CLOSED')
        if (w.winner) return fail('BUZZER_LOCKED')
        if (!w.open) return fail('BUZZER_CLOSED')
        w.winner = command.playerId
        w.open = false
        this.d.phase = 'BUZZ_LOCKED'
        return ok([{ type: 'EVENT', event: { type: 'buzz_accepted', playerId: command.playerId, reactionMs: 10, roundNumber: 1 } }])
      }
      case 'PROVIDER_STATUS':
        return ok()
      case 'RECOVER_AFTER_RESTART':
        this.d.phase = this.d.phase === 'LOBBY' ? 'LOBBY' : 'RECOVERING'
        return ok()
      case 'START_GAME':
      case 'PAUSE':
      case 'RESUME':
      case 'SKIP_ROUND':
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
      })),
      hostId: this.d.hostId,
      spectatorCount: this.d.spectators.filter((s) => s.connected).length,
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
