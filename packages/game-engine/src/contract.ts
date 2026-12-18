/**
 * Game Engine facade contract (owned by the Lead; implementation owned by Agent A2).
 *
 * The engine is a PURE, synchronous, deterministic state machine for ONE room:
 *  - no I/O, no timers, no Date.now(): time is passed in as `now` (server epoch ms)
 *  - randomness and id generation are injected
 *  - the server calls `handle()` for authenticated commands and `tick()` when
 *    `nextDeadline()` is reached; it then broadcasts fresh snapshots
 *  - side effects that need I/O (playback, catalog lookups, socket removal) are returned
 *    as `EngineEffect`s for the server to execute
 *
 * Because Node.js runs the engine on a single thread and `handle()` is synchronous, two
 * buzzes can never interleave: the first BUZZ command processed for an open window wins.
 */
import type {
  AnswerInput,
  AvatarSpec,
  ClipWindow,
  ErrorCode,
  GameEvent,
  GameResults,
  PlaybackReportStatus,
  PrivatePlayerState,
  PublicRoomState,
  RoomSettings,
  RoomSettingsPatch,
  LiveSettingsPatch,
  Rng,
  SpectatorState,
  Track,
  TimingConfig,
  CategoryId,
  CriterionId,
  TrackFact,
  AnswerOptions,
} from '@firstbeat/shared'

export type ParticipantRef = { kind: 'player'; id: string } | { kind: 'spectator'; id: string }

export type EngineCommand =
  // ── membership ──
  | { type: 'PLAYER_JOIN'; player: { id: string; name: string; avatar: AvatarSpec } }
  | { type: 'PLAYER_LEAVE'; playerId: string }
  | { type: 'PLAYER_CONNECTION'; playerId: string; connected: boolean }
  | { type: 'PLAYER_UPDATE_PROFILE'; playerId: string; name: string; avatar: AvatarSpec }
  | { type: 'PLAYER_LATENCY'; playerId: string; latencyMs: number }
  | { type: 'SPECTATOR_CONNECTION'; spectatorId: string; connected: boolean }
  /** Spectator session ended (left / revoked). Removes the record; a demo controller reverts to the host. */
  | { type: 'SPECTATOR_LEAVE'; spectatorId: string }
  /** Host removes a spectator device (e.g. an unknown TV). Emits PARTICIPANT_REMOVED (participantKind 'spectator'). */
  | { type: 'KICK_SPECTATOR'; by: string; spectatorId: string }
  | { type: 'KICK'; by: string; playerId: string }
  | { type: 'TRANSFER_HOST'; by: string; playerId: string }
  // ── lobby / host controls ──
  | { type: 'UPDATE_SETTINGS'; by: string; patch: RoomSettingsPatch }
  /**
   * Host, during a game: clip length / answer time / selection time / rounds. Applies from the next
   * clip lock-in, answer attempt or selection on; the running timer is not changed. `rounds` can't go
   * below the current round.
   */
  | { type: 'UPDATE_LIVE_SETTINGS'; by: string; patch: LiveSettingsPatch }
  // ── answer votes at TRACK_REVEAL (D-024) ──
  /** Server: a fact about this round's song for the reveal (Wikipedia, looked up after lock-in). */
  | { type: 'SET_TRACK_FACT'; roundNumber: number; fact: TrackFact }
  /** Server: multiple-choice options for this round's text criteria (built after lock-in). */
  | { type: 'SET_ANSWER_OPTIONS'; roundNumber: number; options: AnswerOptions }
  /** A player votes on another player's near-miss / disputed answer (may change their vote). */
  | { type: 'VOTE_ANSWER'; by: string; voteId: string; accept: boolean }
  /** The answering player says the game judged this criterion wrongly (once per criterion). */
  | { type: 'DISPUTE_ANSWER'; by: string; attemptId: string; criterion: CriterionId }
  | { type: 'SET_PLAYBACK_CONTROLLER'; by: string; participantId: string }
  /** Server reports provider-level readiness (e.g. Spotify authorized + device present). */
  | { type: 'PROVIDER_STATUS'; status: 'ready' | 'not_ready' | 'unavailable' }
  | { type: 'START_GAME'; by: string }
  | { type: 'PAUSE'; by: string }
  | { type: 'RESUME'; by: string }
  /**
   * Host skip, or the server's reply to REQUEST_AUTO_TRACK when no track exists
   * (`by: 'system'` — then `requestId` is REQUIRED and must match the pending request).
   */
  | { type: 'SKIP_ROUND'; by: string; requestId?: string }
  | { type: 'END_GAME'; by: string }
  | { type: 'PLAY_AGAIN'; by: string }
  | { type: 'RETURN_TO_LOBBY'; by: string }
  // ── round ──
  /** Server delivers DJ suggestions requested via REQUEST_SUGGESTIONS. */
  | {
      type: 'SET_SUGGESTIONS'
      roundNumber: number
      /** Echo of REQUEST_SUGGESTIONS.requestId; replies for any other request are rejected as STALE. */
      requestId?: string
      tracks: Track[]
      status: 'ready' | 'empty' | 'error'
    }
  /**
   * DJ (or the server on the DJ's behalf) locks in a track. The server resolves the
   * candidate id / custom input into a full Track before dispatching.
   */
  | {
      type: 'SELECT_TRACK'
      by: string
      roundNumber: number
      track: Track
      /**
       * Present when the server answers REQUEST_AUTO_TRACK; must match the pending request
       * (otherwise STALE). The engine must also accept and store such a reply while the room is
       * PAUSED/RECOVERING and apply it on resume.
       */
      requestId?: string
    }
  | { type: 'BUZZ'; playerId: string; windowId: string; buzzId: string }
  | { type: 'SUBMIT_ANSWER'; playerId: string; attemptId: string; answer: AnswerInput }
  | { type: 'REVIEW_DECISION'; by: string; reviewId: string; accept: boolean }
  | {
      type: 'PLAYBACK_REPORT'
      /** Participant id of the reporting device, or 'server' for API-driven providers. */
      from: string
      commandId: string
      roundNumber: number
      status: PlaybackReportStatus
      positionMs?: number
      errorCode?: string
    }
  // ── recovery ──
  /** After restoring from a persisted snapshot (server restart). */
  /**
   * After restoring from a persisted snapshot (server restart). MUST be the first command after
   * restoreRoomEngine(); the server must NOT call tick() before it. The engine discards or rebases
   * every deadline that elapsed during the downtime (no fast-forwarding) and marks players offline.
   */
  | { type: 'RECOVER_AFTER_RESTART' }

/** Playback requests for the server's PlaybackCoordinator, which routes them to a provider. */
export type PlaybackRequest =
  | { commandId: string; roundNumber: number; action: 'prepare'; track: Track; clip: ClipWindow }
  | { commandId: string; roundNumber: number; action: 'play' | 'resume'; atServerTime: number; fromClipMs: number }
  /** TRACK_REVEAL: keep playing the revealed song past the clip until a stop (D-024). */
  | { commandId: string; roundNumber: number; action: 'play_on'; atServerTime: number; fromClipMs: number }
  | { commandId: string; roundNumber: number; action: 'pause' | 'stop'; fadeOut?: boolean }

export type EngineEffect =
  /** Broadcast a transient public event (animation/sound hint). */
  | { type: 'EVENT'; event: GameEvent }
  /** Route a playback request. `target` is the controller participant, 'dj', or 'server'. */
  | { type: 'PLAYBACK'; target: { kind: 'participant'; id: string } | { kind: 'server' }; request: PlaybackRequest }
  /** Ask the server to load DJ suggestions for a round; answer with SET_SUGGESTIONS. */
  | {
      type: 'REQUEST_SUGGESTIONS'
      /** Correlates the reply (SET_SUGGESTIONS.requestId). Unique per request. */
      requestId: string
      gameNumber: number
      roundNumber: number
      djId: string
      categoryIds: CategoryId[]
      excludeTrackIds: string[]
    }
  /**
   * Ask the server to auto-select a track (DJ timed out and no cached suggestion was usable).
   * Server answers with SELECT_TRACK (by = djId) or SKIP_ROUND (by = 'system') if impossible.
   */
  | {
      type: 'REQUEST_AUTO_TRACK'
      /** Correlates the reply (SELECT_TRACK.requestId or SKIP_ROUND.requestId). */
      requestId: string
      gameNumber: number
      roundNumber: number
      djId: string
      categoryIds: CategoryId[]
      excludeTrackIds: string[]
    }
  /** Disconnect/notify a removed participant. */
  | {
      type: 'PARTICIPANT_REMOVED'
      /** Participant id (a player id, or a spectator id when participantKind is 'spectator'). */
      playerId: string
      reason: 'kicked' | 'left'
      participantKind?: 'player' | 'spectator'
    }
  /** Persist results (best effort). */
  | { type: 'GAME_FINISHED'; results: GameResults }
  /** The room has no reason to exist anymore (everyone left). */
  | { type: 'ROOM_EMPTY' }

export type EngineResult =
  | {
      ok: true
      effects: EngineEffect[]
      /** Command-specific outcome. BUZZ always sets `buzz` (also for idempotent duplicates). */
      outcome?: { buzz?: { accepted: boolean; winnerId: string | null } }
    }
  | { ok: false; error: { code: ErrorCode; message?: string } }

export interface RoomEngineOptions {
  roomId: string
  code: string
  hostPlayer: { id: string; name: string; avatar: AvatarSpec }
  settings: RoomSettings
  /** Injected randomness (DJ choice, clip start…). */
  rng: Rng
  /** Injected unique id generator (window ids, attempt ids, command ids…). */
  newId: () => string
  now: number
  /** Optional timing overrides (tests / FIRSTBEAT_FAST_TIMERS). Defaults: TIMING in shared. */
  timing?: Partial<TimingConfig>
}

/** Serializable snapshot for persistence and crash recovery. Opaque to the server. */
export interface EngineSnapshot {
  schemaVersion: number
  data: unknown
}

export interface RoomEngine {
  readonly roomId: string
  readonly code: string

  handle(command: EngineCommand, now: number): EngineResult
  /** Process every deadline <= now (may cascade through several phases). */
  tick(now: number): EngineEffect[]
  /** Earliest pending deadline (server ms), or null if nothing is scheduled. */
  nextDeadline(): number | null

  /** Monotonic state version; bumps on every observable change. */
  version(): number
  getPublicState(now: number): PublicRoomState
  /** Throws if the player does not exist. */
  getPrivateState(playerId: string, now: number): PrivatePlayerState
  getSpectatorState(spectatorId: string): SpectatorState

  hasPlayer(playerId: string): boolean
  isHost(playerId: string): boolean
  /** The DJ of the current round, or null. */
  currentDjId(): string | null
  /** Track ids already played in this game (for catalog exclusion). */
  playedTrackIds(): string[]
  /** Server-side only: the full track for the current round (never send to clients). */
  currentTrack(): Track | null
  /** Suggestions currently offered to the DJ (to resolve a candidate id). */
  currentSuggestions(): Track[]

  snapshot(): EngineSnapshot
}

export type CreateRoomEngine = (options: RoomEngineOptions) => RoomEngine
export type RestoreRoomEngine = (
  snapshot: EngineSnapshot,
  deps: { rng: Rng; newId: () => string; now: number; timing?: Partial<TimingConfig> },
) => RoomEngine
