import { randomUUID } from 'node:crypto'
import type { Logger } from 'pino'
import type { EngineCommand, EngineEffect, EngineResult, RoomEngine } from '@firstbeat/game-engine'
import type { PlaybackObservation } from '@firstbeat/music-provider'
import type {
  CustomTrackInput,
  PlaybackCommand,
  PlaybackMode,
  PlayerProfileInput,
  PublicRoomState,
  RoomSettingsPatch,
  SyncPayload,
  Track,
  TrackCandidate,
} from '@firstbeat/shared'
import { MAX_PLAYERS_PER_ROOM, toTrackCandidate } from '@firstbeat/shared'
import type { CatalogService } from '../catalog/catalog-service'
import type { Clock, TimerHandle } from '../clock'
import { AppError } from '../errors'
import type { RoomRepository } from '../persistence/repository'
import { PlaybackCoordinator } from '../playback/playback-coordinator'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { SessionStore } from '../sessions/session-store'
import { uniquePlayerName } from './names'
import type { ParticipantConnection, RoomTransport } from './types'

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

/** Buzz windows whose winner is remembered for late-press acks. */
const MAX_REMEMBERED_WINDOWS = 16

/** Phases in which the DJ can browse the catalog. */
const DJ_BROWSING_PHASES = new Set(['DJ_SELECTION', 'TRACK_SELECTION'])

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
  /** Winner per buzz window (recent windows only), so late presses learn who won. */
  private readonly buzzWinners = new Map<string, string>()
  private closed = false
  /** Server time when the last connection left (null while someone is connected). */
  private emptySinceAt: number | null

  constructor(
    private readonly engine: RoomEngine,
    private readonly deps: RoomRuntimeDeps,
  ) {
    this.roomId = engine.roomId
    this.code = engine.code
    this.logger = deps.logger.child({ roomId: this.roomId })
    this.emptySinceAt = deps.clock.now()
    this.coordinator = new PlaybackCoordinator(
      {
        roomId: this.roomId,
        playbackMode: () => this.playbackMode(),
        currentDjId: () => this.engine.currentDjId(),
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
    // handle() never processes deadlines: settle every expired one first so the command sees
    // the phase it would see had the timer fired exactly on time.
    this.processDueDeadlines(now)
    let result: EngineResult
    try {
      result = this.engine.handle(command, now)
    } catch (err) {
      this.logger.error({ err, command: command.type }, 'engine.handle threw')
      return { ok: false, error: { code: 'INTERNAL' } }
    }
    if (result.ok) this.runEffects(result.effects)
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

  updateProfile(playerId: string, profile: PlayerProfileInput): void {
    const state = this.publicState()
    const name = uniquePlayerName(
      profile.name,
      state.players.filter((p) => p.id !== playerId).map((p) => p.name),
    )
    this.dispatchOrThrow({ type: 'PLAYER_UPDATE_PROFILE', playerId, name, avatar: profile.avatar })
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

  djSelectTrack(djId: string, selection: { candidateId: string } | { custom: CustomTrackInput }): void {
    const state = this.publicState()
    if (this.engine.currentDjId() !== djId) throw new AppError('NOT_DJ')
    const round = state.round
    if (!round) throw new AppError('INVALID_PHASE')
    let track: Track | null
    if ('candidateId' in selection) {
      track = this.deps.catalog.resolveCandidate({
        roomId: this.roomId,
        roundNumber: round.number,
        djId,
        candidateId: selection.candidateId,
        suggestions: this.engine.currentSuggestions(),
      })
    } else {
      const allowed =
        state.settings.playbackMode === 'manual' || state.settings.categoryIds.includes('custom')
      if (!allowed) throw new AppError('TRACK_NOT_AVAILABLE', 'custom tracks are not allowed in this room')
      track = this.deps.catalog.createCustomTrack(selection.custom)
    }
    if (!track) throw new AppError('TRACK_NOT_AVAILABLE')
    if (this.engine.playedTrackIds().includes(track.id)) throw new AppError('TRACK_ALREADY_PLAYED')
    this.dispatchOrThrow({ type: 'SELECT_TRACK', by: djId, roundNumber: round.number, track })
  }

  /**
   * Buzz arbitration. The engine decides synchronously; the ack tells every loser who won.
   * Losing buzzes (window already taken) are answered with `accepted: false`, not an error.
   */
  buzz(playerId: string, windowId: string, buzzId: string): { accepted: boolean; winnerId: string | null } {
    const result = this.dispatch({ type: 'BUZZ', playerId, windowId, buzzId })
    const activeWinner = this.engine.getPublicState(this.now()).round?.activeBuzz?.playerId ?? null
    if (result.ok) {
      const accepted = activeWinner === playerId
      if (accepted) this.rememberBuzzWinner(windowId, playerId)
      return { accepted, winnerId: this.buzzWinners.get(windowId) ?? activeWinner }
    }
    const code = result.error.code
    // A window that already has a winner answers every later press with `accepted: false`,
    // whatever phase the engine moved on to (BUZZ_LOCKED, ANSWERING…).
    const knownWinner = this.buzzWinners.get(windowId)
    if (knownWinner && code !== 'NOT_ELIGIBLE' && code !== 'RATE_LIMITED') {
      return { accepted: knownWinner === playerId, winnerId: knownWinner }
    }
    if (code === 'BUZZER_LOCKED' || code === 'DUPLICATE') {
      // The engine names the window's winner in the message (`winner:<id>`).
      const named = /^winner:(.+)$/.exec(result.error.message ?? '')?.[1] ?? null
      const winnerId = named ?? activeWinner
      return { accepted: winnerId === playerId, winnerId }
    }
    throw new AppError(result.error.code, result.error.message)
  }

  private rememberBuzzWinner(windowId: string, playerId: string): void {
    this.buzzWinners.set(windowId, playerId)
    while (this.buzzWinners.size > MAX_REMEMBERED_WINDOWS) {
      const oldest = this.buzzWinners.keys().next().value
      if (oldest === undefined) break
      this.buzzWinners.delete(oldest)
    }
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

  /** Spectator leaves voluntarily: revoke the session and close the connection. */
  removeSpectator(spectatorId: string): void {
    const conn = this.connections.get(spectatorId)
    this.deps.sessions.revokeParticipant(this.roomId, spectatorId)
    if (conn) {
      this.detach(conn)
      conn.emit('session:ended', { reason: 'left' })
      conn.disconnect()
    }
  }

  // ───────────────────────── lifecycle ─────────────────────────

  /** Restored from a snapshot: everyone is offline until they reconnect. */
  recoverAfterRestart(): void {
    const state = this.publicState()
    for (const p of state.players) {
      if (p.connected) this.dispatch({ type: 'PLAYER_CONNECTION', playerId: p.id, connected: false })
    }
    this.dispatch({ type: 'RECOVER_AFTER_RESTART' })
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
        this.deps.transport.emit('game:event', effect.event)
        return
      case 'PLAYBACK':
        this.coordinator.handle(effect.target, effect.request)
        return
      case 'REQUEST_SUGGESTIONS':
        this.loadSuggestions(effect.roundNumber, effect.categoryIds, effect.excludeTrackIds)
        return
      case 'REQUEST_AUTO_TRACK':
        this.autoSelectTrack(effect.roundNumber, effect.djId, effect.categoryIds, effect.excludeTrackIds)
        return
      case 'PARTICIPANT_REMOVED':
        this.removeParticipant(effect.playerId, effect.reason)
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

  private loadSuggestions(roundNumber: number, categoryIds: PublicRoomState['settings']['categoryIds'], excludeTrackIds: string[]): void {
    const source = this.engine.getPublicState(this.now()).settings.catalogSource
    this.deps.catalog
      .suggest({ roomId: this.roomId, source, categoryIds, excludeTrackIds })
      .then((tracks) => {
        if (this.closed) return
        this.dispatch({ type: 'SET_SUGGESTIONS', roundNumber, tracks, status: tracks.length > 0 ? 'ready' : 'empty' })
      })
      .catch((err: unknown) => {
        this.logger.warn({ err }, 'suggestions failed')
        if (this.closed) return
        this.dispatch({ type: 'SET_SUGGESTIONS', roundNumber, tracks: [], status: 'error' })
      })
  }

  private autoSelectTrack(
    roundNumber: number,
    djId: string,
    categoryIds: PublicRoomState['settings']['categoryIds'],
    excludeTrackIds: string[],
  ): void {
    const source = this.engine.getPublicState(this.now()).settings.catalogSource
    const skip = () => {
      if (this.closed) return
      const res = this.dispatch({ type: 'SKIP_ROUND', by: 'system' })
      if (!res.ok) this.logger.warn({ code: res.error.code }, 'system SKIP_ROUND rejected')
    }
    this.deps.catalog
      .suggest({ roomId: this.roomId, source, categoryIds, excludeTrackIds, limit: 1 })
      .then((tracks) => {
        if (this.closed) return
        const track = tracks[0]
        if (!track) return skip()
        const res = this.dispatch({ type: 'SELECT_TRACK', by: djId, roundNumber, track })
        if (!res.ok && res.error.code !== 'STALE' && res.error.code !== 'INVALID_PHASE') skip()
      })
      .catch((err: unknown) => {
        this.logger.warn({ err }, 'auto track selection failed')
        skip()
      })
  }

  private removeParticipant(playerId: string, reason: 'kicked' | 'left'): void {
    this.deps.sessions.revokeParticipant(this.roomId, playerId)
    this.coordinator.forgetParticipant(playerId)
    this.latency.delete(playerId)
    const conn = this.connections.get(playerId)
    if (!conn) return
    this.connections.delete(playerId)
    if (this.connections.size === 0) this.emptySinceAt = this.now()
    conn.emit('session:ended', { reason })
    // Defer so a pending ack (e.g. for `room:leave`) is delivered before the socket closes.
    setImmediate(() => conn.disconnect())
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

  private processDueDeadlines(now: number): void {
    const deadline = this.safeNextDeadline()
    if (deadline == null || deadline > now) return
    let effects: EngineEffect[]
    try {
      effects = this.engine.tick(now)
    } catch (err) {
      this.logger.error({ err }, 'engine.tick threw')
      return
    }
    this.runEffects(effects)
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
