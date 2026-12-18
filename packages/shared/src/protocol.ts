/**
 * Wire protocol between the web client and the server.
 *
 * HTTP (REST, JSON) is used for creating/joining rooms and obtaining a session token.
 * Socket.IO is used for everything realtime. The socket handshake MUST carry
 * `auth: { token }` from the REST response; the server derives the player/spectator
 * identity and room from the token only — never from client-sent ids.
 *
 * Every client→server event takes an ack callback receiving an Ack<T>.
 */
import type { ReactionEmoji } from './constants'
import type { CustomTrackInput, ClipWindow, TrackCandidate } from './track'
import type { RoomSettings, RoomSettingsPatch, LiveSettingsPatch, CriterionId } from './settings'
import type {
  AnswerInput,
  AvatarSpec,
  PrivatePlayerState,
  PublicRoomState,
  SpectatorState,
} from './state'

// ───────────────────────────── Errors ─────────────────────────────

export const ERROR_CODES = [
  'UNAUTHORIZED',
  'ROOM_NOT_FOUND',
  'ROOM_FULL',
  'ROOM_CLOSED',
  'NOT_HOST',
  'NOT_DJ',
  'NOT_PLAYBACK_CONTROLLER',
  'INVALID_PHASE',
  'INVALID_PAYLOAD',
  'INVALID_SETTINGS',
  'NOT_ELIGIBLE',
  'DUPLICATE',
  'STALE',
  'RATE_LIMITED',
  'BUZZER_CLOSED',
  'BUZZER_LOCKED',
  'ALREADY_SUBMITTED',
  'TRACK_NOT_AVAILABLE',
  'TRACK_ALREADY_PLAYED',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_NOT_AUTHORIZED',
  'NOT_ENOUGH_PLAYERS',
  'GAME_IN_PROGRESS',
  'PLAYER_NOT_FOUND',
  'INTERNAL',
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

export interface ApiError {
  code: ErrorCode
  /** Developer-facing detail. UI text is chosen by the client from `code` via i18n. */
  message?: string
}

export type Ack<T = void> = { ok: true; data: T } | { ok: false; error: ApiError }

// ───────────────────────────── REST DTOs ─────────────────────────────

export interface PlayerProfileInput {
  name: string
  avatar: AvatarSpec
}

export interface CreateRoomRequest {
  profile: PlayerProfileInput
  settings?: RoomSettingsPatch
  /** The host's own Spotify playlists to take songs from (songSource 'playlists'). Server-side only. */
  playlists?: RoomPlaylist[]
}

/** A Spotify playlist chosen as a room's song source (kept on the server, shown only to the host). */
export interface RoomPlaylist {
  id: string
  name: string
}

/** One of the account's Spotify playlists (host only). */
export interface SpotifyPlaylistEntry {
  id: string
  name: string
  trackCount: number | null
  /** Spotify gives its songs only for the account's own (or collaborative) playlists. */
  readable: boolean
  imageUrl: string | null
}

/** POST /api/spotify/game-playlist — the finished game's songs as a private playlist (D-024). */
export type GamePlaylistResponse =
  | { status: 'ok'; url: string; added: number; skipped: number }
  | { status: 'needs_reconnect' | 'not_authorized' | 'nothing_to_save' | 'error' }

/** GET /api/spotify/playlists */
export type SpotifyPlaylistsResponse =
  | { status: 'ok'; playlists: SpotifyPlaylistEntry[] }
  | { status: 'needs_reconnect' | 'not_authorized' | 'error' }

export interface JoinRoomRequest {
  profile: PlayerProfileInput
  /** If the client holds a previous session token for this room, it can resume instead of re-joining. */
  resumeToken?: string
}

export interface SessionResponse {
  roomId: string
  code: string
  role: 'player' | 'spectator'
  /** Player id or spectator id. */
  participantId: string
  /** Opaque bearer token (keep in localStorage per room; never log it). */
  token: string
}

export interface ProviderInfo {
  playbackModes: Array<{
    mode: 'demo' | 'manual' | 'spotify'
    available: boolean
    isRealAudio: boolean
    /** i18n key explaining why it's unavailable. */
    unavailableReason: string | null
  }>
  catalogs: Array<{
    source: 'builtin' | 'spotify'
    available: boolean
    unavailableReason: string | null
    filters: Record<'decade' | 'genre' | 'region' | 'theme', 'reliable' | 'approximate' | 'unsupported'>
    trackCount: number | null
  }>
  spotify: {
    /** Code is present but gameplay is gated. */
    gameplayEnabled: boolean
    configured: boolean
    policyNote: string
  }
}

/** Spotify Connect device the room's playback would use (host only; never track data). */
export type SpotifyDeviceInfo =
  | { status: 'ok'; name: string; type: string | null }
  | { status: 'no_device' | 'picked_device_missing' | 'not_authorized' | 'premium_required' | 'rate_limited' | 'forbidden' | 'error' }

/** GET /api/server-info */
export interface ServerInfoResponse {
  /**
   * How other devices on the home network reach this server (e.g. "http://192.168.3.65:3001"), or
   * PUBLIC_URL. Used for join links / QR codes when the host's browser uses localhost.
   */
  lanOrigins: string[]
}

/** A TV that can show TV mode with one click (LG webOS on the home network). Host only. */
export interface TvDeviceInfo {
  id: string
  name: string
  host: string
  /** Paired before: the TV will not ask to allow the connection again. */
  paired: boolean
}

/** GET /api/tv/devices */
export interface TvDevicesResponse {
  /** False when TV control is switched off on the server. */
  enabled: boolean
  devices: TvDeviceInfo[]
}

/** POST /api/tv/open */
export interface TvOpenResponse {
  result: 'opened' | 'unreachable' | 'rejected' | 'timeout' | 'cert_changed' | 'failed' | 'not_found' | 'busy' | 'no_lan_address'
}

/** One of the account's Spotify Connect devices (host only; no track data). */
export interface SpotifyDeviceEntry {
  id: string
  name: string
  /** Spotify's device type, e.g. "Computer", "Smartphone", "TV", "Speaker", "AVR". */
  type: string | null
  isActive: boolean
  /** Spotify does not accept remote commands for this device. */
  isRestricted: boolean
  /** The device FIRSTBEAT will play on. */
  chosen: boolean
}

/** GET /api/spotify/devices */
export type SpotifyDevicesResponse =
  | { status: 'ok'; devices: SpotifyDeviceEntry[]; picked: boolean }
  | { status: 'not_authorized' | 'premium_required' | 'rate_limited' | 'forbidden' | 'error' }

/** GET /api/spotify/status */
export interface SpotifyStatusResponse {
  configured: boolean
  gameplayEnabled: boolean
  connected: boolean
  /** Only for the host, and only while connected. */
  device: SpotifyDeviceInfo | null
  /**
   * This browser runs on the server computer, so it can finish the Spotify sign-in itself
   * (in a popup) instead of showing a link to open there.
   */
  sameDevice: boolean
  /** The connection includes permission to read the account's playlists (older ones must reconnect). */
  canReadPlaylists: boolean
}

/**
 * POST /api/spotify/link (host only). Spotify accepts plain-http redirect URIs only for loopback
 * addresses, so the sign-in usually has to happen in a browser on the computer running the server:
 * `url` opens the Spotify sign-in there. Single use; expires at `expiresAt` (server time, ms).
 */
export interface SpotifyLinkResponse {
  url: string
  /** See SpotifyStatusResponse.sameDevice. */
  sameDevice: boolean
  code: string
  expiresAt: number
}

// ───────────────────────────── Playback ─────────────────────────────

/**
 * Parameters for synthesized demo audio. Generated server-side from an opaque seed so the
 * playback device learns nothing about the real track.
 */
export interface DemoAudioSpec {
  seed: number
  bpm: number
  /** Semitone offset of the key relative to A4 = 440 Hz. */
  rootSemitone: number
  scale: 'major' | 'minor' | 'dorian' | 'mixolydian' | 'pentatonic'
  /** Instrument flavor hint for the synth. */
  timbre: 'pluck' | 'pad' | 'square' | 'bell'
}

export type ClientPlaybackSource =
  | { kind: 'demo'; spec: DemoAudioSpec }
  /** Manual cue instructions. Only ever sent to the DJ (who already knows the track). */
  | { kind: 'manual'; cue: { title: string; artists: string[]; startMs: number } }

/** Commands sent to the playback controller connection (demo / manual modes). */
export type PlaybackCommand =
  | {
      commandId: string
      roundNumber: number
      action: 'prepare'
      source: ClientPlaybackSource
      clip: Pick<ClipWindow, 'startMs' | 'durationMs'>
    }
  | {
      commandId: string
      roundNumber: number
      action: 'play' | 'resume'
      /** Server time at which audio should start; convert with the clock offset. */
      atServerTime: number
      /** Clip-relative position to start/resume from. */
      fromClipMs: number
    }
  | {
      commandId: string
      roundNumber: number
      /** TRACK_REVEAL: keep playing the revealed song past the clip until a stop (D-024). */
      action: 'play_on'
      atServerTime: number
      fromClipMs: number
    }
  | {
      commandId: string
      roundNumber: number
      action: 'pause' | 'stop'
      /** stop only: fade out over ~2 s instead of cutting (end of a played-on song). */
      fadeOut?: boolean
    }

export type PlaybackReportStatus = 'ready' | 'playing' | 'paused' | 'stopped' | 'error'

export interface PlaybackReport {
  commandId: string
  roundNumber: number
  status: PlaybackReportStatus
  /** Clip-relative position, if known. */
  positionMs?: number
  /** e.g. 'autoplay_blocked', 'audio_context_failed', 'cue_failed'. */
  errorCode?: string
}

// ───────────────────────────── Game events ─────────────────────────────

/**
 * Transient public events for animations/sound. State snapshots remain the source of truth;
 * a client that misses an event must still render correctly from the snapshot.
 * Events MUST NOT contain hidden track information or unrevealed answer text.
 */
export type GameEvent =
  | { type: 'player_joined'; playerId: string }
  | { type: 'player_left'; playerId: string; reason: 'left' | 'kicked' }
  | { type: 'host_changed'; playerId: string }
  | { type: 'game_started'; gameNumber: number }
  | { type: 'dj_assigned'; playerId: string; roundNumber: number }
  | { type: 'track_locked'; roundNumber: number; auto: boolean }
  | { type: 'buzz_accepted'; playerId: string; reactionMs: number; roundNumber: number }
  | {
      type: 'answer_result'
      playerId: string
      roundNumber: number
      verdicts: Partial<Record<CriterionId, 'correct' | 'incorrect' | 'not_attempted'>>
      points: number
    }
  | { type: 'steal_opened'; roundNumber: number; criteria: CriterionId[] }
  | { type: 'round_revealed'; roundNumber: number }
  /** A player scored in 3+ rounds in a row (sent at each new step from 3). */
  | { type: 'streak'; playerId: string; count: number }
  | {
      type: 'answer_vote_result'
      roundNumber: number
      playerId: string
      criterion: CriterionId
      accepted: boolean
      points: number
    }
  | { type: 'game_finished'; gameNumber: number; winnerId: string | null }
  | { type: 'game_aborted' }
  | { type: 'notice'; key: string; params?: Record<string, string | number> }

/** A song a player prepared for their next DJ turn; `played` once it was played in this game. */
export interface QueuedTrack extends TrackCandidate {
  played: boolean
}

/** At most this many songs in a player's queue. */
export const MAX_QUEUED_TRACKS = 5

/** An emoji reaction broadcast to the room. */
export interface RoomReaction {
  id: string
  playerId: string
  emoji: ReactionEmoji
}

// ───────────────────────────── Socket events ─────────────────────────────

export interface SyncPayload {
  public: PublicRoomState
  /** Null for spectators. */
  private: PrivatePlayerState | null
  spectator: SpectatorState | null
}

export interface ClientToServerEvents {
  /** Request a full snapshot (used after reconnect). */
  'room:sync': (ack: (res: Ack<SyncPayload>) => void) => void
  /** NTP-style clock sample. `clientSentAt` is echoed back; server time is authoritative. */
  'clock:ping': (payload: { clientSentAt: number }, ack: (res: Ack<{ clientSentAt: number; serverNow: number }>) => void) => void

  'room:updateSettings': (patch: RoomSettingsPatch, ack: (res: Ack) => void) => void
  /** Host only, during a game: clip length / answer time / selection time / rounds. */
  'room:updateLiveSettings': (patch: LiveSettingsPatch, ack: (res: Ack) => void) => void
  'room:updateProfile': (profile: PlayerProfileInput, ack: (res: Ack) => void) => void
  'room:kick': (payload: { playerId: string }, ack: (res: Ack) => void) => void
  'room:transferHost': (payload: { playerId: string }, ack: (res: Ack) => void) => void
  /** Host picks which participant/spectator device plays demo audio. */
  'room:setPlaybackController': (payload: { participantId: string }, ack: (res: Ack) => void) => void
  'room:leave': (ack: (res: Ack) => void) => void

  'game:start': (ack: (res: Ack) => void) => void
  'game:pause': (ack: (res: Ack) => void) => void
  'game:resume': (ack: (res: Ack) => void) => void
  /** Host: skip the current round (e.g. playback broken). */
  'game:skipRound': (ack: (res: Ack) => void) => void
  /** Host: end the game now and show results. */
  'game:end': (ack: (res: Ack) => void) => void
  /** Host: from GAME_COMPLETE, immediately start a new game with the same room and settings. */
  'game:playAgain': (ack: (res: Ack) => void) => void
  /** Host: from GAME_COMPLETE, go back to the lobby (scores reset, players kept). */
  'game:returnToLobby': (ack: (res: Ack) => void) => void

  'dj:refreshSuggestions': (ack: (res: Ack) => void) => void
  'dj:search': (payload: { query: string }, ack: (res: Ack<{ results: TrackCandidate[] }>) => void) => void
  'dj:selectTrack': (
    payload: { candidateId: string } | { custom: CustomTrackInput } | { queuedTrackId: string },
    ack: (res: Ack) => void,
  ) => void
  /** "Minu järjekord" (D-024): search songs for your next DJ turn — locked while a clip plays. */
  'queue:search': (payload: { query: string }, ack: (res: Ack<{ results: TrackCandidate[] }>) => void) => void
  'queue:add': (payload: { candidateId: string }, ack: (res: Ack<{ queue: QueuedTrack[] }>) => void) => void
  'queue:remove': (payload: { trackId: string }, ack: (res: Ack<{ queue: QueuedTrack[] }>) => void) => void
  'queue:get': (ack: (res: Ack<{ queue: QueuedTrack[] }>) => void) => void
  'dj:review': (payload: { reviewId: string; accept: boolean }, ack: (res: Ack) => void) => void
  /** A player's emoji reaction, shown flying over every screen of the room (rate-limited). */
  'reaction:send': (payload: { emoji: ReactionEmoji }, ack: (res: Ack) => void) => void
  /** TRACK_REVEAL: vote on another player's near-miss / disputed answer. */
  'answer:vote': (payload: { voteId: string; accept: boolean }, ack: (res: Ack) => void) => void
  /** TRACK_REVEAL: the answering player says the game judged their answer wrongly. */
  'answer:dispute': (payload: { attemptId: string; criterion: CriterionId }, ack: (res: Ack) => void) => void

  /**
   * The ack is sent immediately after arbitration. `accepted` is true only for the single
   * winning buzz of the window. Client timestamps are not accepted and never trusted.
   */
  buzz: (
    payload: { windowId: string; buzzId: string },
    ack: (res: Ack<{ accepted: boolean; winnerId: string | null }>) => void,
  ) => void
  'answer:submit': (payload: { attemptId: string; answer: AnswerInput }, ack: (res: Ack) => void) => void

  'playback:report': (report: PlaybackReport, ack: (res: Ack) => void) => void
}

export interface ServerToClientEvents {
  'state:public': (state: PublicRoomState) => void
  'state:private': (state: PrivatePlayerState) => void
  'state:spectator': (state: SpectatorState) => void
  'game:event': (event: GameEvent) => void
  /** Someone in the room reacted (ephemeral, never stored). */
  'room:reaction': (reaction: RoomReaction) => void
  'playback:command': (command: PlaybackCommand) => void
  /** Another connection took over this session (e.g. same player opened a new tab). */
  'session:replaced': () => void
  /** This participant was removed (kicked) or the room closed. */
  'session:ended': (payload: { reason: 'kicked' | 'room_closed' | 'left' }) => void
}

/** Settings payload used by the create-game screen. */
export type CreateGameSettings = Partial<RoomSettings>
