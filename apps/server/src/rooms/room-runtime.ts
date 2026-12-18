import { randomUUID } from 'node:crypto'
import type { Logger } from 'pino'
import type { EngineCommand, EngineEffect, EngineResult, RoomEngine } from '@firstbeat/game-engine'
import type { PlaybackObservation } from '@firstbeat/music-provider'
import type {
  RoomPlaylist,
  CatalogSource,
  CategoryId,
  CustomTrackInput,
  PlaybackCommand,
  PlaybackMode,
  PlayerProfileInput,
  PublicRoomState,
  RoomSettingsPatch,
  LiveSettingsPatch,
  ReactionEmoji,
  SyncPayload,
  Track,
  TrackCandidate,
  QueuedTrack,
  GamePlaylistResponse,
} from '@firstbeat/shared'
import { MAX_PLAYERS_PER_ROOM, MAX_QUEUED_TRACKS, enabledCriteria, getCategory, toTrackCandidate } from '@firstbeat/shared'
import type { CatalogService } from '../catalog/catalog-service'
import type { Clock, TimerHandle } from '../clock'
import { AppError } from '../errors'
import type { RoomRepository } from '../persistence/repository'
import { PlaybackCoordinator } from '../playback/playback-coordinator'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { SessionStore } from '../sessions/session-store'
import { uniquePlayerName } from './names'
import type { ParticipantConnection, RoomTransport } from './types'
import { buildAnswerOptions } from './answer-options'

export interface RoomRuntimeDeps {
  clock: Clock
  logger: Logger
  catalog: CatalogService
  providers: ProviderRegistry
  repository: RoomRepository
  sessions: SessionStore
  transport: RoomTransport
  /** Called once after the room closed (registry bookkeeping). */
  onClosed: (roomId: string) => void
  /** Trailing debounce for snapshot persistence after phase/membership changes. */
  persistDebounceMs: number
}

/** Delay before retrying a failing tick, so an engine fault can never spin the CPU. */
const TICK_RETRY_MS = 1_000
/** Minimum change before a latency sample is forwarded to the engine (avoids broadcast churn). */
const LATENCY_MIN_DELTA_MS = 15

/** A spectator session issued but never connected holds a slot (and lives) this long. */
export const SPECTATOR_PENDING_TTL_MS = 2 * 60_000
/** A spectator session whose device has been disconnected this long expires. */
export const SPECTATOR_IDLE_TTL_MS = 10 * 60_000
/** Kicked session tokens remembered per room (bounded). */
const MAX_BANNED_TOKENS = 256
/** Upper bound of deadlines settled before one command (guards against a stuck engine). */
const MAX_PRE_TICKS = 1_000

type AsyncRequestEffect = Extract<EngineEffect, { type: 'REQUEST_SUGGESTIONS' | 'REQUEST_AUTO_TRACK' }>

/** Auto DJ in Spotify mode: candidates checked for Spotify availability before giving up a round. */
const AUTO_DJ_CANDIDATES = 8
/** Auto DJ (Spotify): songs whose original year is checked before giving up on Spotify, and the time for it. */
const AUTO_DJ_SPOTIFY_TRIES = 3
const AUTO_DJ_YEAR_BUDGET_MS = 8_000
/** DJ suggestions taken from the curated catalog when Spotify has nothing for the categories. */
const SUGGESTIONS_FROM_FALLBACK = 6

function shuffleTracks(tracks: Track[]): Track[] {
  const out = [...tracks]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** Phases in which the DJ can browse the catalog. */
const DJ_BROWSING_PHASES = new Set(['DJ_SELECTION', 'TRACK_SELECTION'])
/** While a clip plays or someone answers, queue searches are locked: no looking up what you hear. */
const QUEUE_LOCKED_PHASES = new Set(['COUNTDOWN', 'LISTENING', 'BUZZ_LOCKED', 'ANSWERING', 'ANSWER_VALIDATION', 'STEAL'])

/**
 * Runtime for ONE room: owns the RoomEngine, its single deadline timer, its live connections,
 * snapshot distribution, effect execution and snapshot persistence.
 *
 * All engine calls happen on Node's single thread; `dispatch` is synchronous so buzz
 * arbitration is atomic.
 */
export class RoomRuntime {
  readonly roomId: string
  readonly code: string
  private readonly connections = new Map<string, ParticipantConnection>()
  private reactionSeq = 0
  /** Each player's songs for their next DJ turn, and their latest queue search results (server only). */
  private readonly queues = new Map<string, Track[]>()
  private readonly queueResults = new Map<string, Map<string, Track>>()
  private factKey: string | null = null
  private optionsKey: string | null = null
  private preparedTrack: { roundNumber: number; track: Track } | null = null
  private gameSongs: { gameNumber: number; tracks: Track[] } = { gameNumber: -1, tracks: [] }
  private readonly coordinator: PlaybackCoordinator
  private readonly logger: Logger
  private timer: TimerHandle | null = null
  private armedDeadline: number | null = null
  private lastBroadcastVersion = -1
  private lastPersistFingerprint = ''
  private persistTimer: NodeJS.Timeout | null = null
  private persistChain: Promise<void> = Promise.resolve()
  private dirtySincePersist = false
  private readonly latency = new Map<string, number>()
  /** Spectator id → last time its device was seen (attach/detach). Absent: never connected. */
  private readonly spectatorSeen = new Map<string, number>()
  /**
   * Token hashes of kicked participants' sessions: a kicked player/spectator cannot come straight
   * back with the same session / resume token (join and spectate refuse it with UNAUTHORIZED).
   * Deliberate party-game choice: there are no accounts, so a kicked person CAN rejoin as a fresh
   * profile with a new join (new browser profile / cleared storage); the host can simply kick again.
   * Memory only (bounded; forgotten on restart or when the room closes).
   */
  private readonly bannedTokenHashes = new Set<string>()
  private closed = false
  /** The host's Spotify playlists (songSource 'playlists'); server-side only — they reveal the pool. */
  private playlists: RoomPlaylist[] = []
  /** Server time when the last connection left (null while someone is connected). */
  private emptySinceAt: number | null
  /** Server time the runtime was created (room creation or restore). */
  readonly createdAt: number
  /** False until a first socket attached (rooms that are never used get a short TTL). */
  private claimed = false

  constructor(
    private readonly engine: RoomEngine,
    private readonly deps: RoomRuntimeDeps,
  ) {
    this.roomId = engine.roomId
    this.code = engine.code
    this.logger = deps.logger.child({ roomId: this.roomId })
    this.emptySinceAt = deps.clock.now()
    this.createdAt = this.emptySinceAt
    this.coordinator = new PlaybackCoordinator(
      {
        roomId: this.roomId,
        playbackMode: () => this.playbackMode(),
        currentDjId: () => this.engine.currentDjId(),
        currentGameNumber: () => this.engine.getPublicState(this.now()).gameNumber,
        sendCommand: (participantId, command) => this.sendPlaybackCommand(participantId, command),
        reportFromServer: (observation) => this.reportFromServer(observation),
      },
      deps.providers,
      this.logger,
    )
  }

  // ───────────────────────── state access ─────────────────────────

  get isClosed(): boolean {
    return this.closed
  }

  get emptySince(): number | null {
    return this.emptySinceAt
  }

  get connectionCount(): number {
    return this.connections.size
  }

  /** True once any socket attached (or the room was restored after a restart). */
  get isClaimed(): boolean {
    return this.claimed
  }

  /** Restored rooms were in use before the restart: they keep the normal empty-room TTL. */
  markClaimed(): void {
    this.claimed = true
  }

  now(): number {
    return this.deps.clock.now()
  }

  publicState(): PublicRoomState {
    return this.engine.getPublicState(this.now())
  }

  hasPlayer(playerId: string): boolean {
    return this.engine.hasPlayer(playerId)
  }

  isHost(playerId: string): boolean {
    return this.engine.isHost(playerId)
  }

  syncPayload(participantId: string, role: 'player' | 'spectator'): SyncPayload {
    const now = this.now()
    return {
      public: this.engine.getPublicState(now),
      private: role === 'player' ? this.engine.getPrivateState(participantId, now) : null,
      spectator: role === 'spectator' ? this.engine.getSpectatorState(participantId) : null,
    }
  }

  /** Test/diagnostic hook: the engine (server-side only; never expose to clients). */
  get engineForTests(): RoomEngine {
    return this.engine
  }

  // ───────────────────────── commands ─────────────────────────

  /**
   * Runs one command through the engine, executes its effects, broadcasts fresh snapshots if
   * the version changed and re-arms the deadline timer. Never throws.
   */
  dispatch(command: EngineCommand): EngineResult {
    if (this.closed) return { ok: false, error: { code: 'ROOM_CLOSED' } }
    const now = this.now()
    // handle() never processes deadlines: settle every deadline strictly before `now` first so the
    // command sees the phase it would see had the timer fired exactly on time. A deadline equal to
    // `now` is left to the timer: the engine itself accepts commands at `now <= deadline`.
    this.processDueDeadlines(now)
    let result: EngineResult
    try {
      result = this.engine.handle(command, now)
    } catch (err) {
      this.logger.error({ err, command: command.type }, 'engine.handle threw')
      return { ok: false, error: { code: 'INTERNAL' } }
    }
    if (result.ok) this.runEffects(result.effects)
    else if (result.error.code === 'INTERNAL') {
      // Engine faults may describe internal state: log them, never forward the text to clients.
      this.logger.error({ command: command.type, detail: result.error.message }, 'engine reported an internal error')
      result = { ok: false, error: { code: 'INTERNAL' } }
    }
    this.afterChange()
    return result
  }

  /** Like dispatch, but throws an AppError when the engine rejects the command. */
  dispatchOrThrow(command: EngineCommand): void {
    const result = this.dispatch(command)
    if (!result.ok) throw new AppError(result.error.code, result.error.message)
  }

  joinPlayer(profile: PlayerProfileInput): string {
    const state = this.publicState()
    if (state.players.length >= MAX_PLAYERS_PER_ROOM) throw new AppError('ROOM_FULL')
    const name = uniquePlayerName(
      profile.name,
      state.players.map((p) => p.name),
    )
    const id = randomUUID()
    this.dispatchOrThrow({ type: 'PLAYER_JOIN', player: { id, name, avatar: profile.avatar } })
    this.markOfflineUntilConnected(id)
    return id
  }

  /**
   * The engine treats a newly added player as connected. Until their socket actually attaches,
   * mark them offline so a REST-only join never counts as present (DJ choice, start checks…).
   */
  markOfflineUntilConnected(playerId: string): void {
    if (this.connections.has(playerId)) return
    const player = this.publicState().players.find((p) => p.id === playerId)
    if (player?.connected) this.dispatch({ type: 'PLAYER_CONNECTION', playerId, connected: false })
  }

  /** Host removes a participant: a player (KICK) or a spectator device (KICK_SPECTATOR). */
  kick(by: string, participantId: string): void {
    if (!this.engine.hasPlayer(participantId) && this.isSpectator(participantId)) {
      this.dispatchOrThrow({ type: 'KICK_SPECTATOR', by, spectatorId: participantId })
      return
    }
    this.dispatchOrThrow({ type: 'KICK', by, playerId: participantId })
  }

  updateProfile(playerId: string, profile: PlayerProfileInput): void {
    const state = this.publicState()
    const name = uniquePlayerName(
      profile.name,
      state.players.filter((p) => p.id !== playerId).map((p) => p.name),
    )
    this.dispatchOrThrow({ type: 'PLAYER_UPDATE_PROFILE', playerId, name, avatar: profile.avatar })
  }

  getPlaylists(): RoomPlaylist[] {
    return this.playlists.map((p) => ({ ...p }))
  }

  setPlaylists(by: string, playlists: RoomPlaylist[]): void {
    if (!this.engine.isHost(by)) throw new AppError('NOT_HOST')
    this.playlists = playlists.map((p) => ({ ...p }))
  }

  /** Songs of the room's playlists (songSource 'playlists'), or null when categories apply. */
  private async playlistSongs(excludeTrackIds: string[]): Promise<Track[] | null> {
    const settings = this.engine.getPublicState(this.now()).settings
    if (settings.songSource !== 'playlists' || settings.playbackMode !== 'spotify' || this.playlists.length === 0) return null
    const exclude = new Set(excludeTrackIds)
    const seen = new Set<string>()
    const songs = (await this.deps.providers.spotify.playlistTracks(this.playlists.map((p) => p.id))).filter(
      (t) => !exclude.has(t.id) && !seen.has(t.id) && seen.add(t.id),
    )
    return songs.length > 0 ? shuffleTracks(songs) : null
  }

  async updateSettings(by: string, patch: RoomSettingsPatch): Promise<void> {
    if (!this.engine.isHost(by)) throw new AppError('NOT_HOST')
    const wantsSpotify = patch.playbackMode === 'spotify' || patch.catalogSource === 'spotify'
    if (wantsSpotify) {
      const spotify = this.deps.providers.spotify
      const connected = spotify.gameplayEnabled && (await spotify.isRoomConnected(this.roomId))
      if (!connected) throw new AppError('PROVIDER_UNAVAILABLE')
      if (this.closed) throw new AppError('ROOM_CLOSED')
    }
    this.dispatchOrThrow({ type: 'UPDATE_SETTINGS', by, patch })
    if (patch.playbackMode === 'spotify') this.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' })
  }

  /**
   * Looks up a "did you know?" fact for the locked-in song (Wikipedia, D-024) once per round; the
   * engine keeps it hidden until the reveal. Failures just mean no fact.
   */
  private lookupFact(roundNumber: number, track: Track): void {
    const facts = this.deps.providers.facts
    if (!facts) return
    const key = `${this.engine.getPublicState(this.now()).gameNumber}:${roundNumber}:${track.id}`
    if (this.factKey === key) return
    this.factKey = key
    facts
      .factFor(track.title, track.artists)
      .then((fact) => {
        if (fact && !this.closed) this.dispatch({ type: 'SET_TRACK_FACT', roundNumber, fact })
      })
      .catch((err: unknown) => this.logger.debug({ err }, 'fact lookup failed'))
  }

  /**
   * Multiple-choice options for this round (D-024): the same artist's other songs and songs of the
   * room's kind of music as wrong options. Built once per round while the song is being prepared; the
   * engine shows them only to an answering player.
   */
  private buildOptions(roundNumber: number, track: Track): void {
    const key = `${this.engine.getPublicState(this.now()).gameNumber}:${roundNumber}:${track.id}`
    if (this.optionsKey === key) return
    this.optionsKey = key
    const settings = this.engine.getPublicState(this.now()).settings
    const source = settings.catalogSource
    const exclude = [track.id]
    const safe = <T>(p: Promise<T[]>) => p.catch((err: unknown) => (this.logger.debug({ err }, 'answer option lookup failed'), [] as T[]))
    void (async () => {
      const [sameArtist, playlist, similar] = await Promise.all([
        safe(this.deps.catalog.byArtist({ roomId: this.roomId, source, artist: track.artists[0] ?? '', excludeTrackIds: exclude, limit: 10 })),
        safe(this.playlistSongs(exclude).then((songs) => songs ?? [])),
        safe(this.deps.catalog.suggest({ roomId: this.roomId, source, categoryIds: settings.categoryIds, excludeTrackIds: exclude, limit: 20 })),
      ])
      let pool = [...playlist.slice(0, 20), ...similar]
      if (pool.length < 12 && source !== 'builtin') {
        pool = [...pool, ...(await safe(this.deps.catalog.suggest({ roomId: this.roomId, source: 'builtin', categoryIds: settings.categoryIds, excludeTrackIds: exclude, limit: 20 })))]
      }
      if (this.closed) return
      const options = buildAnswerOptions(track, { sameArtist, similar: pool })
      if (options.title || options.artist) this.dispatch({ type: 'SET_ANSWER_OPTIONS', roundNumber, options })
    })().catch((err: unknown) => this.logger.warn({ err }, 'answer options failed'))
  }

  /** The revealed song of a round, kept (server-side) for the game's Spotify playlist. */
  private rememberRevealedSong(roundNumber: number): void {
    const gameNumber = this.engine.getPublicState(this.now()).gameNumber
    if (this.gameSongs.gameNumber !== gameNumber) this.gameSongs = { gameNumber, tracks: [] }
    const prepared = this.preparedTrack
    if (prepared && prepared.roundNumber === roundNumber && !this.gameSongs.tracks.some((t) => t.id === prepared.track.id)) {
      this.gameSongs.tracks.push(prepared.track)
    }
  }

  /** Host, after the game: the game's songs as a new private playlist on the Spotify account. */
  async saveGamePlaylist(by: string): Promise<GamePlaylistResponse> {
    if (!this.engine.isHost(by)) throw new AppError('NOT_HOST')
    const state = this.publicState()
    if (state.phase !== 'GAME_COMPLETE') throw new AppError('INVALID_PHASE')
    const tracks = this.gameSongs.gameNumber === state.gameNumber ? [...this.gameSongs.tracks] : []
    if (tracks.length === 0) return { status: 'nothing_to_save' }
    const spotify = this.deps.providers.spotify
    if (!spotify.gameplayEnabled) return { status: 'not_authorized' }
    const day = new Date(this.now())
    const date = `${day.getDate()}.${day.getMonth() + 1}.${day.getFullYear()}`
    return spotify.createGamePlaylist(`FIRSTBEAT – ${state.settings.roomName} – ${date}`, 'Pick. Buzz. Win. — FIRSTBEAT', tracks)
  }

  /** Broadcasts a player's emoji reaction to the room (ephemeral; not engine state). */
  react(by: string, emoji: ReactionEmoji): void {
    if (this.closed) throw new AppError('ROOM_CLOSED')
    if (!this.engine.hasPlayer(by)) throw new AppError('PLAYER_NOT_FOUND')
    this.deps.transport.emit('room:reaction', { id: `r${++this.reactionSeq}`, playerId: by, emoji })
  }

  /** Host, during a game: clip length / answer time / selection time / rounds (next use on). */
  updateLiveSettings(by: string, patch: LiveSettingsPatch): void {
    this.dispatchOrThrow({ type: 'UPDATE_LIVE_SETTINGS', by, patch })
  }

  /** Re-evaluates provider readiness (e.g. after Spotify connect/disconnect). */
  async refreshProviderStatus(): Promise<void> {
    if (this.closed || this.playbackMode() !== 'spotify') return
    const spotify = this.deps.providers.spotify
    const connected = spotify.gameplayEnabled && (await spotify.isRoomConnected(this.roomId))
    this.dispatch({ type: 'PROVIDER_STATUS', status: connected ? 'ready' : spotify.gameplayEnabled ? 'not_ready' : 'unavailable' })
  }

  async djSearch(djId: string, query: string): Promise<TrackCandidate[]> {
    const { roundNumber, state } = this.requireDjBrowsing(djId)
    const tracks = await this.deps.catalog.search({
      roomId: this.roomId,
      roundNumber,
      djId,
      source: state.settings.catalogSource,
      query,
      categoryIds: state.settings.categoryIds,
      excludeTrackIds: this.engine.playedTrackIds(),
    })
    return tracks.map(toTrackCandidate)
  }

  async djRefreshSuggestions(djId: string): Promise<void> {
    const { roundNumber, state } = this.requireDjBrowsing(djId)
    const played = this.engine.playedTrackIds()
    const current = this.engine.currentSuggestions().map((t) => t.id)
    const source = state.settings.catalogSource
    const categoryIds = state.settings.categoryIds
    let tracks = await this.deps.catalog.suggest({
      roomId: this.roomId,
      source,
      categoryIds,
      excludeTrackIds: [...played, ...current],
    })
    if (tracks.length === 0) {
      tracks = await this.deps.catalog.suggest({ roomId: this.roomId, source, categoryIds, excludeTrackIds: played })
    }
    this.dispatchOrThrow({
      type: 'SET_SUGGESTIONS',
      roundNumber,
      tracks,
      status: tracks.length > 0 ? 'ready' : 'empty',
    })
  }

  // ───────────────────────── DJ queue ("Minu järjekord", D-024) ─────────────────────────

  private requireQueueUse(playerId: string): PublicRoomState {
    if (!this.engine.hasPlayer(playerId)) throw new AppError('PLAYER_NOT_FOUND')
    const state = this.publicState()
    if (state.settings.djMode === 'auto') throw new AppError('NOT_ELIGIBLE', 'no DJ turns with Auto DJ')
    return state
  }

  private queueView(playerId: string): QueuedTrack[] {
    const played = new Set(this.engine.playedTrackIds())
    return (this.queues.get(playerId) ?? []).map((t) => ({ ...toTrackCandidate(t), played: played.has(t.id) }))
  }

  async queueSearch(playerId: string, query: string): Promise<TrackCandidate[]> {
    const state = this.requireQueueUse(playerId)
    const phase = state.phase === 'PAUSED' || state.phase === 'RECOVERING' ? state.suspendedPhase : state.phase
    if (phase && QUEUE_LOCKED_PHASES.has(phase)) throw new AppError('INVALID_PHASE', 'search is locked while a song plays')
    const tracks = await this.deps.catalog.searchForQueue({
      roomId: this.roomId,
      source: state.settings.catalogSource,
      query,
      categoryIds: state.settings.categoryIds,
      excludeTrackIds: this.engine.playedTrackIds(),
    })
    this.queueResults.set(playerId, new Map(tracks.map((t) => [t.id, t])))
    return tracks.map(toTrackCandidate)
  }

  queueAdd(playerId: string, candidateId: string): QueuedTrack[] {
    this.requireQueueUse(playerId)
    const track = this.queueResults.get(playerId)?.get(candidateId)
    if (!track) throw new AppError('TRACK_NOT_AVAILABLE')
    const queue = this.queues.get(playerId) ?? []
    if (!queue.some((t) => t.id === track.id)) {
      if (queue.length >= MAX_QUEUED_TRACKS) throw new AppError('NOT_ELIGIBLE', 'queue is full')
      this.queues.set(playerId, [...queue, track])
    }
    return this.queueView(playerId)
  }

  queueRemove(playerId: string, trackId: string): QueuedTrack[] {
    this.requireQueueUse(playerId)
    this.queues.set(playerId, (this.queues.get(playerId) ?? []).filter((t) => t.id !== trackId))
    return this.queueView(playerId)
  }

  queueGet(playerId: string): QueuedTrack[] {
    if (!this.engine.hasPlayer(playerId)) throw new AppError('PLAYER_NOT_FOUND')
    return this.queueView(playerId)
  }

  async djSelectTrack(
    djId: string,
    selection: { candidateId: string } | { custom: CustomTrackInput } | { queuedTrackId: string },
  ): Promise<void> {
    const state = this.publicState()
    if (this.engine.currentDjId() !== djId) throw new AppError('NOT_DJ')
    const round = state.round
    if (!round) throw new AppError('INVALID_PHASE')
    let track: Track | null
    if ('queuedTrackId' in selection) {
      track = this.queues.get(djId)?.find((t) => t.id === selection.queuedTrackId) ?? null
    } else if ('candidateId' in selection) {
      track = this.deps.catalog.resolveCandidate({
        roomId: this.roomId,
        roundNumber: round.number,
        djId,
        candidateId: selection.candidateId,
        suggestions: this.engine.currentSuggestions(),
      })
    } else {
      const allowed =
        state.settings.playbackMode !== 'demo' || state.settings.categoryIds.includes('custom')
      if (!allowed) throw new AppError('TRACK_NOT_AVAILABLE', 'custom tracks are not allowed in this room')
      track = this.deps.catalog.createCustomTrack(selection.custom)
    }
    if (!track) throw new AppError('TRACK_NOT_AVAILABLE')
    if (this.engine.playedTrackIds().includes(track.id)) throw new AppError('TRACK_ALREADY_PLAYED')
    // Spotify tracks: the original release year comes from MusicBrainz (the answer key for "year").
    track = await this.deps.catalog.withOriginalYear(track)
    if (this.closed) throw new AppError('ROOM_CLOSED')
    // The engine re-validates DJ, phase and round after the wait.
    this.dispatchOrThrow({ type: 'SELECT_TRACK', by: djId, roundNumber: round.number, track })
    // A queued song is used up.
    const queue = this.queues.get(djId)
    if (queue) this.queues.set(djId, queue.filter((t) => t.id !== track.id))
  }

  /**
   * Buzz arbitration. The engine decides synchronously and reports the outcome of the pressed
   * window (`outcome.buzz`, also for re-sent presses), so every ack describes THAT window — not
   * whatever window happens to be current. Losing presses on a taken window are answered with
   * `accepted: false` and the winner, not an error.
   */
  buzz(playerId: string, windowId: string, buzzId: string): { accepted: boolean; winnerId: string | null } {
    const result = this.dispatch({ type: 'BUZZ', playerId, windowId, buzzId })
    if (result.ok) {
      const outcome = result.outcome?.buzz
      if (!outcome) {
        this.logger.error({ windowId }, 'engine accepted BUZZ without a buzz outcome')
        throw new AppError('INTERNAL')
      }
      return { accepted: outcome.accepted, winnerId: outcome.winnerId }
    }
    const code = result.error.code
    if (code === 'BUZZER_LOCKED') {
      // The pressed window is locked; the engine names its winner (`winner:<id>`).
      const winnerId = /^winner:(.+)$/.exec(result.error.message ?? '')?.[1] ?? null
      return { accepted: false, winnerId }
    }
    throw new AppError(code, result.error.message)
  }

  reportLatency(playerId: string, latencyMs: number): void {
    const rounded = Math.max(0, Math.round(latencyMs))
    const previous = this.latency.get(playerId)
    if (previous !== undefined && Math.abs(previous - rounded) < LATENCY_MIN_DELTA_MS) return
    this.latency.set(playerId, rounded)
    if (!this.engine.hasPlayer(playerId)) return
    this.dispatch({ type: 'PLAYER_LATENCY', playerId, latencyMs: rounded })
  }

  // ───────────────────────── connections ─────────────────────────

  /**
   * Registers a live connection. A second connection for the same participant replaces the
   * first (`session:replaced` + disconnect).
   */
  attach(connection: ParticipantConnection): void {
    if (this.closed) {
      connection.emit('session:ended', { reason: 'room_closed' })
      connection.disconnect()
      return
    }
    const pid = connection.participantId
    const previous = this.connections.get(pid)
    this.connections.set(pid, connection)
    this.emptySinceAt = null
    this.claimed = true
    if (connection.role === 'spectator') this.spectatorSeen.set(pid, this.now())
    if (previous && previous.connectionId !== connection.connectionId) {
      previous.emit('session:replaced')
      previous.disconnect()
    }
    this.coordinator.beginConnect(pid)
    if (!previous) {
      if (connection.role === 'player') {
        this.dispatch({ type: 'PLAYER_CONNECTION', playerId: pid, connected: true })
      } else {
        this.dispatch({ type: 'SPECTATOR_CONNECTION', spectatorId: pid, connected: true })
      }
    }
    this.sendSnapshotTo(connection)
    this.coordinator.finishConnect(pid, this.currentRoundNumber())
  }

  /** Called when a connection closed. Ignored if it was already replaced. */
  detach(connection: ParticipantConnection): void {
    const pid = connection.participantId
    if (this.connections.get(pid)?.connectionId !== connection.connectionId) return
    this.connections.delete(pid)
    this.latency.delete(pid)
    if (this.connections.size === 0) this.emptySinceAt = this.now()
    if (connection.role === 'spectator') this.spectatorSeen.set(pid, this.now())
    if (this.closed) return
    if (connection.role === 'player') {
      if (this.engine.hasPlayer(pid)) this.dispatch({ type: 'PLAYER_CONNECTION', playerId: pid, connected: false })
    } else {
      this.dispatch({ type: 'SPECTATOR_CONNECTION', spectatorId: pid, connected: false })
    }
  }

  isCurrentConnection(connection: ParticipantConnection): boolean {
    return this.connections.get(connection.participantId)?.connectionId === connection.connectionId
  }

  /** Spectator leaves voluntarily: revoke the session, remove it from the engine, close the connection. */
  removeSpectator(spectatorId: string): void {
    const conn = this.connections.get(spectatorId)
    if (conn?.role === 'player') return
    this.endSpectatorSession(spectatorId, 'left')
    if (conn) {
      conn.emit('session:ended', { reason: 'left' })
      conn.disconnect()
    }
  }

  /**
   * Spectator slots in use: connected devices plus sessions issued less than
   * SPECTATOR_PENDING_TTL_MS ago that have not connected yet. Sessions of devices that went away
   * do not hold a slot (they can still resume while their session lives).
   */
  spectatorSlotsInUse(): number {
    const now = this.now()
    const ids = new Set<string>()
    for (const conn of this.connections.values()) if (conn.role === 'spectator') ids.add(conn.participantId)
    for (const s of this.deps.sessions.sessionsForRoom(this.roomId, 'spectator')) {
      if (!this.spectatorSeen.has(s.participantId) && now - s.issuedAt < SPECTATOR_PENDING_TTL_MS) ids.add(s.participantId)
    }
    return ids.size
  }

  /** Records a spectator device as seen (restored sessions start their idle timer at restore). */
  noteSpectatorSeen(spectatorId: string, at = this.now()): void {
    if (!this.spectatorSeen.has(spectatorId)) this.spectatorSeen.set(spectatorId, at)
  }

  /**
   * Expires spectator sessions that never connected (after SPECTATOR_PENDING_TTL_MS) or whose
   * device has been gone for SPECTATOR_IDLE_TTL_MS. Returns how many expired.
   */
  sweepSpectators(now = this.now()): number {
    if (this.closed) return 0
    const expired = new Set<string>()
    for (const s of this.deps.sessions.sessionsForRoom(this.roomId, 'spectator')) {
      const id = s.participantId
      if (this.connections.has(id) || expired.has(id)) continue
      const seen = this.spectatorSeen.get(id)
      const stale = seen === undefined ? now - s.issuedAt >= SPECTATOR_PENDING_TTL_MS : now - seen >= SPECTATOR_IDLE_TTL_MS
      if (stale) expired.add(id)
    }
    for (const id of expired) this.endSpectatorSession(id, 'expired')
    return expired.size
  }

  /** True if this token (by hash) belonged to a participant kicked from this room. */
  isTokenBanned(tokenHash: string): boolean {
    return this.bannedTokenHashes.has(tokenHash)
  }

  // ───────────────────────── lifecycle ─────────────────────────

  /**
   * Restored from a snapshot. RECOVER_AFTER_RESTART must be the engine's FIRST command and must not
   * be preceded by a tick: every persisted deadline is in the past after the downtime, and ticking
   * would fast-forward the game through it (e.g. straight to GAME_COMPLETE). The engine discards or
   * rebases those deadlines itself and marks everyone offline until they reconnect.
   */
  recoverAfterRestart(): void {
    if (this.closed) return
    let result: EngineResult
    try {
      result = this.engine.handle({ type: 'RECOVER_AFTER_RESTART' }, this.now())
    } catch (err) {
      this.logger.error({ err }, 'engine.handle threw during RECOVER_AFTER_RESTART')
      throw err
    }
    if (!result.ok) {
      this.logger.error({ code: result.error.code, detail: result.error.message }, 'RECOVER_AFTER_RESTART rejected')
      throw new Error(`RECOVER_AFTER_RESTART rejected: ${result.error.code}`)
    }
    this.runEffects(result.effects)
    this.afterChange()
  }

  /** Closes the room: notifies and disconnects everyone, revokes sessions, deletes the snapshot. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.clearTimer()
    if (this.persistTimer) clearTimeout(this.persistTimer)
    this.persistTimer = null
    for (const conn of this.connections.values()) {
      conn.emit('session:ended', { reason: 'room_closed' })
      conn.disconnect()
    }
    this.connections.clear()
    this.deps.sessions.forgetRoom(this.roomId)
    this.deps.catalog.forgetRoom(this.roomId)
    void this.coordinator.dispose()
    this.persistChain = this.persistChain
      .then(() => this.deps.repository.deleteRoom(this.roomId))
      .catch((err: unknown) => this.logger.error({ err }, 'failed to delete room'))
    this.deps.onClosed(this.roomId)
    this.logger.info('room closed')
  }

  /** Saves the snapshot now (serialized with other writes). */
  persistNow(): Promise<void> {
    if (this.closed) return this.persistChain
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    this.dirtySincePersist = false
    let snapshot
    try {
      snapshot = this.engine.snapshot()
    } catch (err) {
      this.logger.error({ err }, 'engine.snapshot threw')
      return this.persistChain
    }
    const record = { id: this.roomId, code: this.code, snapshot, updatedAt: Date.now() }
    this.persistChain = this.persistChain
      .then(() => this.deps.repository.saveRoom(record))
      .catch((err: unknown) => this.logger.error({ err }, 'failed to persist room snapshot'))
    return this.persistChain
  }

  /** Periodic flush of low-priority changes (scores, latency…). */
  flushIfDirty(): Promise<void> {
    return this.dirtySincePersist ? this.persistNow() : this.persistChain
  }

  // ───────────────────────── internals ─────────────────────────

  private requireDjBrowsing(djId: string): { roundNumber: number; state: PublicRoomState } {
    const state = this.publicState()
    if (this.engine.currentDjId() !== djId) throw new AppError('NOT_DJ')
    if (!state.round || !DJ_BROWSING_PHASES.has(state.phase)) throw new AppError('INVALID_PHASE')
    return { roundNumber: state.round.number, state }
  }

  private playbackMode(): PlaybackMode {
    return this.engine.getPublicState(this.now()).settings.playbackMode
  }

  private currentRoundNumber(): number | null {
    return this.engine.getPublicState(this.now()).round?.number ?? null
  }

  private sendPlaybackCommand(participantId: string, command: PlaybackCommand): boolean {
    const conn = this.connections.get(participantId)
    if (!conn) return false
    conn.emit('playback:command', command)
    return true
  }

  private reportFromServer(observation: PlaybackObservation): void {
    // Provider callbacks may fire while effects are executing: defer to keep dispatch non-reentrant.
    setImmediate(() => {
      if (this.closed) return
      this.dispatch({ type: 'PLAYBACK_REPORT', from: 'server', ...observation })
    })
  }

  private runEffects(effects: readonly EngineEffect[]): void {
    for (const effect of effects) {
      try {
        this.runEffect(effect)
      } catch (err) {
        this.logger.error({ err, effect: effect.type }, 'effect failed')
      }
    }
  }

  private runEffect(effect: EngineEffect): void {
    switch (effect.type) {
      case 'EVENT':
        if (effect.event.type === 'round_revealed') this.rememberRevealedSong(effect.event.roundNumber)
        this.deps.transport.emit('game:event', effect.event)
        return
      case 'PLAYBACK':
        if (effect.request.action === 'prepare') {
          this.preparedTrack = { roundNumber: effect.request.roundNumber, track: effect.request.track }
          this.lookupFact(effect.request.roundNumber, effect.request.track)
          this.buildOptions(effect.request.roundNumber, effect.request.track)
        }
        this.coordinator.handle(effect.target, effect.request)
        return
      case 'REQUEST_SUGGESTIONS':
        this.loadSuggestions(effect)
        return
      case 'REQUEST_AUTO_TRACK':
        this.autoSelectTrack(effect)
        return
      case 'PARTICIPANT_REMOVED':
        this.removeParticipant(effect.playerId, effect.reason, effect.participantKind ?? 'player')
        return
      case 'GAME_FINISHED':
        this.deps.repository.saveGameResult(this.roomId, effect.results).catch((err: unknown) => {
          this.logger.error({ err }, 'failed to save game results')
        })
        return
      case 'ROOM_EMPTY':
        setImmediate(() => this.close())
        return
    }
  }

  /**
   * DJ suggestions. In Spotify mode they come from Spotify itself, filtered by the room's categories;
   * if Spotify finds nothing for them, curated catalog songs that Spotify can play are offered.
   */
  private async suggestWithFallback(source: CatalogSource, categoryIds: CategoryId[], excludeTrackIds: string[]): Promise<Track[]> {
    const fromPlaylists = await this.playlistSongs(excludeTrackIds).catch(() => null)
    if (fromPlaylists) return fromPlaylists.slice(0, SUGGESTIONS_FROM_FALLBACK)
    const tracks = await this.deps.catalog.suggest({ roomId: this.roomId, source, categoryIds, excludeTrackIds })
    if (tracks.length > 0 || source !== 'spotify') return tracks
    const curated = await this.deps.catalog.suggest({ roomId: this.roomId, source: 'builtin', categoryIds, excludeTrackIds, limit: 10 })
    const playable: Track[] = []
    for (const t of curated) {
      if (playable.length >= SUGGESTIONS_FROM_FALLBACK) break
      if (await this.deps.providers.spotify.isPlayable(this.roomId, t)) playable.push(t)
    }
    this.logger.info({ categoryIds, fallback: playable.length }, 'Spotify had no songs for these categories: curated fallback')
    return playable
  }

  /**
   * Auto DJ. Spotify mode: songs come from Spotify, filtered by the room's categories; the original
   * year is checked in MusicBrainz (a decade room skips songs first released in another decade; an
   * unknown year is not asked that round). If Spotify finds nothing, or in demo mode, the curated
   * catalog is used (every category, verified years; in Spotify mode only songs Spotify has).
   */
  private autoDjPick(request: Extract<EngineEffect, { type: 'REQUEST_AUTO_TRACK' }>): void {
    const { requestId, roundNumber, djId, categoryIds, excludeTrackIds } = request
    const reply = (command: EngineCommand) => {
      if (!this.isReplyCurrent(request)) return
      const res = this.dispatch(command)
      if (!res.ok) this.logReplyRejected(request, command.type, res.error.code)
    }
    const skip = () => reply({ type: 'SKIP_ROUND', by: 'system', requestId })
    const spotifyMode = this.playbackMode() === 'spotify'
    void (async () => {
      if (spotifyMode) {
        const fromSpotify = await this.autoDjFromSpotify(categoryIds, excludeTrackIds)
        if (fromSpotify) {
          reply({ type: 'SELECT_TRACK', by: djId, roundNumber, track: fromSpotify, requestId })
          return
        }
      }
      const candidates = await this.deps.catalog.suggest({
        roomId: this.roomId,
        source: 'builtin',
        categoryIds,
        excludeTrackIds,
        limit: spotifyMode ? AUTO_DJ_CANDIDATES : 1,
      })
      for (const track of candidates) {
        if (!this.isReplyCurrent(request)) return
        if (spotifyMode && !(await this.deps.providers.spotify.isPlayable(this.roomId, track))) continue
        reply({ type: 'SELECT_TRACK', by: djId, roundNumber, track, requestId })
        return
      }
      skip()
    })().catch((err: unknown) => {
      this.logger.warn({ err, requestId }, 'auto DJ pick failed')
      skip()
    })
  }

  /** A Spotify song for Auto DJ that fits the room's categories, or null (→ curated fallback). */
  private async autoDjFromSpotify(categoryIds: CategoryId[], excludeTrackIds: string[]): Promise<Track | null> {
    // The host's playlists define the songs (no category filter); otherwise search by categories.
    const fromPlaylists = await this.playlistSongs(excludeTrackIds).catch(() => null)
    const candidates = (
      fromPlaylists ??
      (await this.deps.catalog
        .suggest({ roomId: this.roomId, source: 'spotify', categoryIds, excludeTrackIds, limit: 10 })
        .catch(() => [] as Track[]))
    ).filter((t) => t.provider === 'spotify')
    if (candidates.length === 0) return null
    const decades = fromPlaylists ? [] : categoryIds.flatMap((id) => {
      const c = getCategory(id)
      return c.kind === 'decade' && c.decade != null ? [c.decade] : []
    })
    const settings = this.engine.getPublicState(this.now()).settings
    const yearOnly = enabledCriteria(settings).every((c) => c === 'year')
    const deadline = Date.now() + AUTO_DJ_YEAR_BUDGET_MS
    for (const candidate of shuffleTracks(candidates).slice(0, AUTO_DJ_SPOTIFY_TRIES)) {
      const budget = deadline - Date.now()
      if (budget <= 0) break
      const checked = await this.deps.catalog.withOriginalYear(candidate, budget)
      if (checked.yearSource === 'reference_database') {
        const decade = Math.floor((checked.originalYear ?? 0) / 10) * 10
        if (decades.length > 0 && !decades.includes(decade)) continue // e.g. a 1975 song on an 80s compilation
        return checked
      }
      // MusicBrainz could not confirm the original year: play it, but do not ask for the year.
      if (yearOnly) continue
      return { ...candidate, originalYear: null, yearSource: 'unknown', yearReliability: 'unsupported' }
    }
    return null
  }

  private loadSuggestions(request: Extract<EngineEffect, { type: 'REQUEST_SUGGESTIONS' }>): void {
    const { requestId, roundNumber, categoryIds, excludeTrackIds } = request
    const source = this.engine.getPublicState(this.now()).settings.catalogSource
    const reply = (tracks: Track[], status: 'ready' | 'empty' | 'error') => {
      if (!this.isReplyCurrent(request)) return
      const res = this.dispatch({ type: 'SET_SUGGESTIONS', roundNumber, requestId, tracks, status })
      if (!res.ok) this.logReplyRejected(request, 'SET_SUGGESTIONS', res.error.code)
    }
    this.suggestWithFallback(source, categoryIds, excludeTrackIds)
      .then((tracks) => reply(tracks, tracks.length > 0 ? 'ready' : 'empty'))
      .catch((err: unknown) => {
        this.logger.warn({ err, requestId }, 'suggestions failed')
        reply([], 'error')
      })
  }

  private autoSelectTrack(request: Extract<EngineEffect, { type: 'REQUEST_AUTO_TRACK' }>): void {
    const { requestId, roundNumber, djId, categoryIds, excludeTrackIds } = request
    const settings = this.engine.getPublicState(this.now()).settings
    if (settings.djMode === 'auto') {
      this.autoDjPick(request)
      return
    }
    const source = settings.catalogSource
    const skip = () => {
      if (!this.isReplyCurrent(request)) return
      const res = this.dispatch({ type: 'SKIP_ROUND', by: 'system', requestId })
      if (!res.ok) this.logReplyRejected(request, 'SKIP_ROUND', res.error.code)
    }
    this.deps.catalog
      .suggest({ roomId: this.roomId, source, categoryIds, excludeTrackIds, limit: 1 })
      .then((tracks) => {
        if (!this.isReplyCurrent(request)) return
        const track = tracks[0]
        if (!track) return skip()
        const res = this.dispatch({ type: 'SELECT_TRACK', by: djId, roundNumber, track, requestId })
        if (res.ok) return
        this.logReplyRejected(request, 'SELECT_TRACK', res.error.code)
        // The request is gone (answered, superseded or the phase moved on): nothing to skip.
        if (res.error.code !== 'STALE' && res.error.code !== 'INVALID_PHASE') skip()
      })
      .catch((err: unknown) => {
        this.logger.warn({ err, requestId }, 'auto track selection failed')
        skip()
      })
  }

  /** An async catalog reply still belongs to the running game (and the room is open). */
  private isReplyCurrent(request: AsyncRequestEffect): boolean {
    if (this.closed) return false
    const gameNumber = this.engine.getPublicState(this.now()).gameNumber
    if (gameNumber === request.gameNumber) return true
    this.logger.debug(
      { requestId: request.requestId, requestGame: request.gameNumber, gameNumber },
      'catalog reply for an earlier game dropped',
    )
    return false
  }

  private logReplyRejected(request: AsyncRequestEffect, command: string, code: string): void {
    // STALE / INVALID_PHASE are expected races (the round moved on before the catalog answered).
    const expected = code === 'STALE' || code === 'INVALID_PHASE'
    const fields = { requestId: request.requestId, roundNumber: request.roundNumber, command, code }
    if (expected) this.logger.debug(fields, 'catalog reply no longer wanted by the engine')
    else this.logger.warn(fields, 'catalog reply rejected by the engine')
  }

  private removeParticipant(participantId: string, reason: 'kicked' | 'left', kind: 'player' | 'spectator'): void {
    this.queues.delete(participantId)
    this.queueResults.delete(participantId)
    if (reason === 'kicked') this.banParticipant(participantId)
    this.deps.sessions.revokeParticipant(this.roomId, participantId)
    this.coordinator.forgetParticipant(participantId)
    this.latency.delete(participantId)
    if (kind === 'spectator') this.spectatorSeen.delete(participantId)
    const conn = this.connections.get(participantId)
    if (!conn) return
    this.connections.delete(participantId)
    if (this.connections.size === 0) this.emptySinceAt = this.now()
    conn.emit('session:ended', { reason })
    // Defer so a pending ack (e.g. for `room:leave`) is delivered before the socket closes.
    setImmediate(() => conn.disconnect())
  }

  /** Ends a spectator's session (left / expired) and removes it from the engine. */
  private endSpectatorSession(spectatorId: string, why: 'left' | 'expired'): void {
    const known = this.spectatorSeen.has(spectatorId) || this.connections.has(spectatorId)
    this.deps.sessions.revokeParticipant(this.roomId, spectatorId)
    this.coordinator.forgetParticipant(spectatorId)
    this.spectatorSeen.delete(spectatorId)
    // Drop the connection first so its socket's disconnect is not reported as a mere "offline".
    this.connections.delete(spectatorId)
    if (this.connections.size === 0 && this.emptySinceAt === null) this.emptySinceAt = this.now()
    if (this.closed || !known) return
    const res = this.dispatch({ type: 'SPECTATOR_LEAVE', spectatorId })
    if (!res.ok) this.logger.debug({ code: res.error.code, why }, 'SPECTATOR_LEAVE rejected')
  }

  private isSpectator(participantId: string): boolean {
    if (this.connections.get(participantId)?.role === 'spectator') return true
    if (this.deps.sessions.sessionsForRoom(this.roomId, 'spectator').some((s) => s.participantId === participantId)) {
      return true
    }
    return this.publicState().spectators?.some((s) => s.id === participantId) ?? false
  }

  private banParticipant(participantId: string): void {
    for (const hash of this.deps.sessions.tokenHashesFor(this.roomId, participantId)) {
      this.bannedTokenHashes.add(hash)
      if (this.bannedTokenHashes.size > MAX_BANNED_TOKENS) {
        const oldest = this.bannedTokenHashes.values().next().value
        if (oldest !== undefined) this.bannedTokenHashes.delete(oldest)
      }
    }
  }

  private afterChange(): void {
    if (this.closed) return
    const version = this.engine.version()
    if (version !== this.lastBroadcastVersion) {
      this.lastBroadcastVersion = version
      const state = this.broadcastState()
      if (state) this.schedulePersist(state)
    }
    this.armTimer()
  }

  private broadcastState(): PublicRoomState | null {
    const now = this.now()
    let state: PublicRoomState
    try {
      state = this.engine.getPublicState(now)
    } catch (err) {
      this.logger.error({ err }, 'engine.getPublicState threw')
      return null
    }
    this.deps.transport.emit('state:public', state)
    for (const conn of this.connections.values()) this.sendPrivateTo(conn, now)
    return state
  }

  private sendSnapshotTo(conn: ParticipantConnection): void {
    const now = this.now()
    try {
      conn.emit('state:public', this.engine.getPublicState(now))
    } catch (err) {
      this.logger.error({ err }, 'engine.getPublicState threw')
      return
    }
    this.sendPrivateTo(conn, now)
  }

  private sendPrivateTo(conn: ParticipantConnection, now: number): void {
    try {
      if (conn.role === 'player') {
        if (this.engine.hasPlayer(conn.participantId)) {
          conn.emit('state:private', this.engine.getPrivateState(conn.participantId, now))
        }
      } else {
        conn.emit('state:spectator', this.engine.getSpectatorState(conn.participantId))
      }
    } catch (err) {
      this.logger.error({ err, role: conn.role }, 'failed to build private snapshot')
    }
  }

  private armTimer(): void {
    const deadline = this.safeNextDeadline()
    if (deadline === this.armedDeadline && this.timer) return
    this.clearTimer()
    if (deadline == null) return
    this.armedDeadline = deadline
    this.timer = this.deps.clock.setTimer(() => this.onTimer(deadline), Math.max(0, deadline - this.now()))
  }

  private clearTimer(): void {
    if (this.timer) this.deps.clock.clearTimer(this.timer)
    this.timer = null
    this.armedDeadline = null
  }

  private onTimer(deadline: number): void {
    this.timer = null
    this.armedDeadline = null
    if (this.closed) return
    const now = this.now()
    if (now < deadline) {
      // Timer fired marginally early (clock granularity): wait for the real deadline.
      this.armTimer()
      return
    }
    const versionBefore = this.engine.version()
    let effects: EngineEffect[]
    try {
      effects = this.engine.tick(now)
    } catch (err) {
      this.logger.error({ err }, 'engine.tick threw')
      this.retryTickLater(now)
      return
    }
    this.runEffects(effects)
    this.afterChange()
    const next = this.safeNextDeadline()
    if (next != null && next <= now && this.engine.version() === versionBefore && effects.length === 0) {
      // The engine did not advance a past deadline: back off instead of spinning.
      this.logger.error({ deadline: next }, 'engine did not advance an expired deadline')
      this.retryTickLater(now)
    }
  }

  /**
   * Settles every deadline strictly earlier than `now`, each at its own time (`tick(deadline)`
   * processes that deadline and anything it cascades into up to that instant).
   */
  private processDueDeadlines(now: number): void {
    let previous: number | null = null
    for (let i = 0; i < MAX_PRE_TICKS; i++) {
      const deadline = this.safeNextDeadline()
      if (deadline == null || deadline >= now) return
      if (previous !== null && deadline <= previous) {
        this.logger.error({ deadline }, 'engine did not advance an expired deadline')
        return
      }
      previous = deadline
      let effects: EngineEffect[]
      try {
        effects = this.engine.tick(deadline)
      } catch (err) {
        this.logger.error({ err }, 'engine.tick threw')
        return
      }
      this.runEffects(effects)
    }
  }

  private retryTickLater(now: number): void {
    this.clearTimer()
    const retryAt = now + TICK_RETRY_MS
    this.armedDeadline = retryAt
    this.timer = this.deps.clock.setTimer(() => this.onTimer(retryAt), TICK_RETRY_MS)
  }

  private safeNextDeadline(): number | null {
    try {
      return this.engine.nextDeadline()
    } catch (err) {
      this.logger.error({ err }, 'engine.nextDeadline threw')
      return null
    }
  }

  private fingerprint(state: PublicRoomState): string {
    return JSON.stringify([
      state.phase,
      state.gameNumber,
      state.round?.number ?? null,
      state.hostId,
      state.players.map((p) => p.id),
      state.settings,
    ])
  }

  private schedulePersist(state: PublicRoomState): void {
    const fp = this.fingerprint(state)
    if (fp === this.lastPersistFingerprint) {
      this.dirtySincePersist = true
      return
    }
    this.lastPersistFingerprint = fp
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      void this.persistNow()
    }, this.deps.persistDebounceMs)
    this.persistTimer.unref?.()
  }
}
