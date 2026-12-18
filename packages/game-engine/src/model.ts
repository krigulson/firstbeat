/**
 * Internal, JSON-serializable state of one room. This is exactly what `snapshot()` persists.
 *
 * Phase model: `phase` is the UNDERLYING game phase and is never PAUSED/RECOVERING. A pause or a
 * fault is an overlay (`suspension`) on top of it: the public phase is the overlay kind and the
 * public `suspendedPhase` is the underlying phase. While suspended, the phase timer is frozen
 * (`suspension.remainingMs`) and `deadline` is null.
 */
import type { BuzzerState } from '@firstbeat/buzzer-engine'
import type { RoundRecord } from '@firstbeat/scoring-engine'
import type {
  AnswerInput,
  AvatarSpec,
  CategoryId,
  ClipWindow,
  CriterionId,
  CriterionStatus,
  CriterionVerdict,
  GamePhase,
  GameResults,
  PlaybackReportStatus,
  PlaybackStatus,
  PublicRoomState,
  RevealInfo,
  RoomSettings,
  Track,
  TrackFact,
  AnswerOptions,
  GameSong,
} from '@firstbeat/shared'
import type { PlaybackRequest } from './contract'

export const SNAPSHOT_SCHEMA_VERSION = 1

export type RecoveryReason = NonNullable<PublicRoomState['recoveryReason']>
export type ProviderStatus = 'ready' | 'not_ready' | 'unavailable'

export interface PlayerRecord {
  id: string
  name: string
  avatar: AvatarSpec
  seat: number
  connected: boolean
  /** Server time of the last disconnect while still disconnected, else null. */
  disconnectedAt: number | null
  score: number
  latencyMs: number | null
  joinedAt: number
  /** Rounds in a row with points (updated when a round completes; D-024). */
  streak: number
}

export interface SpectatorRecord {
  id: string
  connected: boolean
  disconnectedAt: number | null
}

export interface Suspension {
  kind: 'PAUSED' | 'RECOVERING'
  /** Only for RECOVERING. */
  reason: RecoveryReason | null
  since: number
  /** Remaining time of the frozen phase timer (null: the phase had no timer / a resume point is used). */
  remainingMs: number | null
}

/** Where a suspended LISTENING/STEAL phase continues. */
export interface ResumePoint {
  phase: 'LISTENING' | 'STEAL'
  /** Buzz-window time that was left when the phase was suspended. */
  windowRemainingMs: number
  /** Clip position to resume from. */
  fromClipMs: number
  /** Audio was playing: re-enter via COUNTDOWN and resume playback. */
  wasPlaying: boolean
  /** Window time already elapsed before the suspension (keeps reaction times honest). */
  elapsedOpenMs: number
  eligiblePlayerIds: string[]
}

export interface PlaybackCommandRecord {
  commandId: string
  action: PlaybackRequest['action']
  issuedAt: number
  /** Controller key the command was routed to. */
  target: string
  reports: PlaybackReportStatus[]
}

export interface RoundPlayback {
  status: PlaybackStatus
  positionMs: number
  updatedAt: number
  errorCode: string | null
  commands: PlaybackCommandRecord[]
  /** Latest prepare command. */
  prepareCommandId: string | null
  /** Latest play/resume command. */
  playCommandId: string | null
  /** Controller key that reported `ready` for the latest prepare (cleared when it disconnects). */
  preparedFor: string | null
  /** Clip timeline while audio is (scheduled to be) playing. */
  anchor: { startedAt: number; fromClipMs: number } | null
  /** Clip position at the last pause. */
  pausedAtClipMs: number
  /** The revealed song is playing on past the clip (TRACK_REVEAL / ROUND_COMPLETE, D-024). */
  playingOn: boolean
  /** The controller must report `playing` by then (initial LISTENING only). */
  playStartDeadline: number | null
}

export interface ReviewRecord {
  reviewId: string
  criterion: CriterionId
  submitted: string
  expected: string
  decision: 'accepted' | 'rejected' | null
  /** `player_left`: the answering player left/was kicked while the review was pending (rejected). */
  decidedBy: 'dj' | 'timeout' | 'dj_absent' | 'skipped' | 'player_left' | null
}

export type AttemptStatus = 'locked' | 'answering' | 'reviewing' | 'resolved'

export interface AttemptRecord {
  attemptId: string
  playerId: string
  buzzId: string
  windowId: string
  acceptedAt: number
  /** Window-relative reaction time (paused time excluded). */
  reactionMs: number
  isFirstBuzz: boolean
  clipPositionMs: number
  /** Criteria offered to the player in this attempt. */
  criteria: CriterionId[]
  /** Answering deadline (set when ANSWERING starts). */
  deadline: number | null
  answer: AnswerInput | null
  submittedAt: number | null
  status: AttemptStatus
  /** Final verdicts once resolved; while reviewing, the verdicts of the non-pending criteria. */
  verdicts: Partial<Record<CriterionId, CriterionVerdict>>
  reviews: ReviewRecord[]
  /**
   * Near misses nobody reviewed (no DJ, DJ timed out / absent): rejected for now, voted on by the
   * players at TRACK_REVEAL (D-024). Engine-internal until then.
   */
  voteCandidates: Array<{ criterion: CriterionId; submitted: string; expected: string; kind?: 'close' | 'aloud' }>
  points: number
  speedBonus: number
  penalty: number
  awarded: CriterionId[]
}

export interface RoundCriterion {
  id: CriterionId
  points: number
  status: CriterionStatus
  awardedTo: string | null
}

export type SuggestionsStatus = 'loading' | 'ready' | 'empty' | 'error'

/** The server's answer to REQUEST_AUTO_TRACK, received while the room was suspended. */
export type AutoTrackReply = { kind: 'track'; track: Track } | { kind: 'skip' }

export interface RoundState {
  number: number
  djId: string
  /** Seat of the DJ (kept even if the DJ leaves, for round-robin). */
  djSeat: number
  startedAt: number
  categoryIds: CategoryId[]
  criteria: RoundCriterion[]
  track: Track | null
  autoSelected: boolean
  clip: ClipWindow | null
  suggestions: Track[]
  suggestionsStatus: SuggestionsStatus
  /** REQUEST_AUTO_TRACK was emitted; waiting for the server's SELECT_TRACK / SKIP_ROUND. */
  awaitingAutoTrack: boolean
  /** requestId of the latest REQUEST_SUGGESTIONS for this round (SET_SUGGESTIONS must echo it). */
  suggestionsRequestId: string | null
  /** requestId of the pending REQUEST_AUTO_TRACK (SELECT_TRACK / system SKIP_ROUND must echo it). */
  autoTrackRequestId: string | null
  /** Reply to the pending REQUEST_AUTO_TRACK that arrived while suspended; applied on resume. */
  pendingAutoReply: AutoTrackReply | null
  /** `disconnectedAt` of the DJ for which the DJ grace period was already handled. */
  djGraceHandledFor: number | null
  playback: RoundPlayback
  buzzer: BuzzerState
  /** Window time elapsed in earlier (suspended) segments of the current window. */
  windowElapsedBeforeMs: number
  resumePoint: ResumePoint | null
  activeBuzz: { playerId: string; acceptedAt: number; reactionMs: number } | null
  attempts: AttemptRecord[]
  /** Players whose buzz was accepted this round. */
  buzzedPlayerIds: string[]
  /** Criteria each player answered wrong this round. */
  wrongCriteria: Record<string, CriterionId[]>
  reveal: RevealInfo | null
  /** Fact for the reveal, set by the server after lock-in (hidden until TRACK_REVEAL). */
  fact: TrackFact | null
  /** Multiple-choice options, set by the server after lock-in; shown only to an answering player. */
  answerOptions: AnswerOptions | null
  /** RoundRecord already pushed to the game's history. */
  recorded: boolean
}

export interface GameRecord {
  number: number
  startedAt: number
  /** Revealed and interrupted track ids (excluded from the rest of the game). */
  playedTrackIds: string[]
  rounds: RoundRecord[]
  /** Revealed songs in order, for the final results (D-024). */
  songs: GameSong[]
}

export interface EngineState {
  schemaVersion: number
  roomId: string
  code: string
  version: number
  settings: RoomSettings
  /** Underlying phase (never PAUSED/RECOVERING; see `suspension`). */
  phase: GamePhase
  phaseStartedAt: number
  deadline: number | null
  suspension: Suspension | null
  players: PlayerRecord[]
  nextSeat: number
  hostId: string
  spectators: SpectatorRecord[]
  /** Demo-mode playback device (player or spectator id); null = follow the host. */
  playbackControllerId: string | null
  providerStatus: ProviderStatus
  gameNumber: number
  game: GameRecord | null
  round: RoundState | null
  previousRanks: Record<string, number>
  results: GameResults | null
  /** Clip start positions used per track id (avoid repeating a window in later games). */
  clipHistory: Record<string, number[]>
}
