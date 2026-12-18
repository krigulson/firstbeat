/**
 * Snapshot types the server sends to clients.
 *
 * PublicRoomState  – broadcast to every participant and spectator. MUST NOT contain the
 *                    current track, its provider identifiers, search results, suggestions,
 *                    or unrevealed answers.
 * PrivatePlayerState – sent only to one player; contains exactly what that player may know.
 *
 * Every timestamp is SERVER epoch milliseconds. Clients convert using their clock offset
 * (see time.ts) and must never use their own clock as the authority.
 */
import type { CategoryId } from './categories'
import type { CriterionId, PlaybackMode, RoomSettings } from './settings'
import type { ClipWindow, RevealedTrack, TrackCandidate } from './track'

export const GAME_PHASES = [
  'LOBBY',
  'DJ_SELECTION',
  'TRACK_SELECTION',
  'PREPARING_PLAYBACK',
  'COUNTDOWN',
  'LISTENING',
  'BUZZ_LOCKED',
  'ANSWERING',
  'ANSWER_VALIDATION',
  'STEAL',
  'TRACK_REVEAL',
  'ROUND_COMPLETE',
  'GAME_COMPLETE',
  'PAUSED',
  'RECOVERING',
  'ABORTED',
] as const

export type GamePhase = (typeof GAME_PHASES)[number]

/** Generated avatar: an emoji on a hue-based gradient. No photos are collected. */
export interface AvatarSpec {
  emoji: string
  /** 0–359 */
  hue: number
}

export interface PublicPlayer {
  id: string
  name: string
  avatar: AvatarSpec
  isHost: boolean
  isDj: boolean
  connected: boolean
  score: number
  /** Join order (stable tiebreaker and round-robin order). */
  seat: number
  /** Server-measured round-trip latency, diagnostics only. Never used to pick a buzz winner. */
  latencyMs: number | null
  /** Rounds in a row in which this player scored (DJ rounds don't break it; D-024). */
  streak: number
}

export type CriterionStatus = 'open' | 'awarded' | 'closed'

export interface PublicCriterion {
  id: CriterionId
  points: number
  status: CriterionStatus
  awardedTo: string | null
}

export type PlaybackStatus = 'idle' | 'preparing' | 'ready' | 'playing' | 'paused' | 'stopped' | 'error'

export interface PublicPlayback {
  mode: PlaybackMode
  status: PlaybackStatus
  /** Position within the CLIP (not the track), at `updatedAt` (server time). */
  positionMs: number
  updatedAt: number
  /** True only for real recordings. Demo playback is always false. */
  isRealAudio: boolean
  errorCode: string | null
}

export interface PublicBuzzer {
  open: boolean
  /** Id of the current buzz window; a buzz must reference it. */
  windowId: string | null
  eligiblePlayerIds: string[]
  closesAt: number | null
}

export interface PublicBuzz {
  playerId: string
  /** Server receive time of the winning buzz. */
  acceptedAt: number
  /** ms between buzzer opening and the server receiving the buzz. */
  reactionMs: number
}

export type CriterionVerdict = 'correct' | 'incorrect' | 'not_attempted'

/** Result of one answering attempt; values are hidden until reveal, verdicts are public. */
export interface PublicAttemptResult {
  attemptId: string
  playerId: string
  verdicts: Partial<Record<CriterionId, CriterionVerdict>>
  points: number
  speedBonus: number
  penalty: number
  /** True while an ambiguous answer awaits the DJ's decision. */
  pendingReview: boolean
}

export interface RevealAttempt {
  attemptId: string
  playerId: string
  answer: AnswerInput
  verdicts: Partial<Record<CriterionId, CriterionVerdict>>
  points: number
}

/**
 * 'close': the game was unsure (a near miss nobody reviewed) — accepted unless more players vote no.
 * 'dispute': the answering player says the game was wrong — accepted only if more players vote yes.
 * 'aloud': the answer was said out loud ("Ütle valjusti") — accepted only if more players vote yes.
 */
export type AnswerVoteKind = 'close' | 'dispute' | 'aloud'

/** A players' vote on one answer, held during TRACK_REVEAL (D-024). Closes at the phase deadline. */
export interface AnswerVote {
  voteId: string
  attemptId: string
  /** The player who answered (does not vote). */
  playerId: string
  criterion: CriterionId
  submitted: string
  expected: string
  kind: AnswerVoteKind
  yesBy: string[]
  noBy: string[]
  result: 'open' | 'accepted' | 'rejected'
  /** Points the vote added to the answering player (0 unless accepted). */
  points: number
}

/** A short fact about the revealed song or its artist (Wikipedia summary, D-024). */
export interface TrackFact {
  text: string
  about: 'song' | 'artist'
  lang: 'et' | 'en'
  source: { label: string; url: string }
}

export interface RevealInfo {
  track: RevealedTrack
  clip: ClipWindow | null
  attempts: RevealAttempt[]
  /** Points earned this round per player (including bonus/penalty). */
  roundPoints: Record<string, number>
  nextDjId: string | null
  /** Votes on near-miss and disputed answers (D-024). */
  votes: AnswerVote[]
  /** "Did you know?" — null when none was found (the client then builds one from the year). */
  fact: TrackFact | null
  /** Why the round ended. */
  endReason: 'all_resolved' | 'no_eligible_players' | 'time_expired' | 'skipped' | 'playback_failed' | 'answered_aloud'
}

export interface PublicRound {
  number: number
  djId: string
  categoryIds: CategoryId[]
  criteria: PublicCriterion[]
  /** Whether the DJ has locked in a track (never which one). */
  trackSelected: boolean
  /** True when the track was auto-selected because the DJ ran out of time. */
  autoSelected: boolean
  clipDurationMs: number
  playback: PublicPlayback
  buzzer: PublicBuzzer
  activeBuzz: PublicBuzz | null
  /** Player currently answering (BUZZ_LOCKED / ANSWERING / ANSWER_VALIDATION). */
  answeringPlayerId: string | null
  /** Public outcome of attempts so far (verdicts only, no answer text). */
  attempts: PublicAttemptResult[]
  /** Present from TRACK_REVEAL on. */
  reveal: RevealInfo | null
}

export interface PlayerGameStats {
  playerId: string
  score: number
  correctAnswers: number
  attempts: number
  /** 0–1, correct criteria / attempted criteria. null if never attempted. */
  accuracy: number | null
  fastestCorrectMs: number | null
  longestStreak: number
  roundsWon: number
  djRounds: number
}

/** A song played in the game (public once revealed). */
export interface GameSong {
  title: string
  artists: string[]
  year: number | null
}

export interface GameResults {
  gameNumber: number
  finishedAt: number
  roundsPlayed: number
  ranking: Array<{ playerId: string; rank: number; score: number }>
  stats: PlayerGameStats[]
  highlights: {
    fastestCorrect: { playerId: string; ms: number } | null
    mostCorrect: { playerId: string; count: number } | null
    longestStreak: { playerId: string; length: number } | null
    bestAccuracy: { playerId: string; accuracy: number } | null
  }
  /** The game's songs in the order they were revealed (D-024). */
  songs?: GameSong[]
}

export type StartBlocker =
  | 'NOT_ENOUGH_PLAYERS'
  | 'PLAYBACK_CONTROLLER_MISSING'
  | 'PLAYBACK_NOT_READY'
  | 'PROVIDER_UNAVAILABLE'
  | 'GAME_IN_PROGRESS'

export interface PublicPlaybackSetup {
  mode: PlaybackMode
  /** Who executes playback: a participant/spectator id, 'dj' (manual mode), or 'server' (API-driven). */
  controller: { kind: 'participant'; id: string; name: string; connected: boolean } | { kind: 'dj' } | { kind: 'server' } | null
  /** Room-level readiness of the provider (e.g. authorized, device available). */
  status: 'ready' | 'not_ready' | 'unavailable'
  isRealAudio: boolean
}

/** A spectator device (e.g. TV mode) — public so the host can pick it as the demo playback device. */
export interface PublicSpectator {
  id: string
  connected: boolean
}

export interface PublicRoomState {
  /** Monotonic; clients ignore snapshots older than the one they hold. */
  version: number
  serverNow: number
  roomId: string
  code: string
  phase: GamePhase
  /** For PAUSED / RECOVERING: the phase that will resume. */
  suspendedPhase: GamePhase | null
  /** Why the game is in RECOVERING, if it is. */
  recoveryReason: 'server_restart' | 'playback_controller_lost' | 'playback_error' | 'dj_lost' | null
  phaseStartedAt: number
  /** When the current phase times out (server time), or null if it has no timer. */
  deadline: number | null
  settings: RoomSettings
  players: PublicPlayer[]
  hostId: string
  spectatorCount: number
  /**
   * Spectator devices in the room (no names — spectators have no profile).
   * Optional (additive, Agent D request): clients fall back to `spectatorCount` when absent.
   */
  spectators?: PublicSpectator[]
  playbackSetup: PublicPlaybackSetup
  gameNumber: number
  totalRounds: number
  round: PublicRound | null
  /** Rank of each player at the start of the current round (for position-change arrows). */
  previousRanks: Record<string, number>
  results: GameResults | null
  canStart: { ok: boolean; blockers: StartBlocker[] }
}

export interface AnswerInput {
  title?: string
  artist?: string
  year?: string
}

export interface PendingReview {
  reviewId: string
  playerId: string
  criterion: CriterionId
  submitted: string
  expected: string
  /** Server time after which the engine decides conservatively (reject). */
  deadline: number
}

export interface PrivateDjState {
  roundNumber: number
  suggestions: TrackCandidate[]
  suggestionsStatus: 'loading' | 'ready' | 'empty' | 'error'
  /** Whether the DJ may type in any track (manual mode / custom category). */
  customEntryAllowed: boolean
  selectedTrack: TrackCandidate | null
  /** Present after selection so a manual-playback DJ can cue the track. */
  clip: ClipWindow | null
  reviews: PendingReview[]
}

/** Multiple-choice options for the text criteria (one is right), shuffled by the server (D-024). */
export interface AnswerOptions {
  title?: string[]
  artist?: string[]
}

export interface PrivateAnswerState {
  attemptId: string
  /** Criteria this player may answer in this attempt. */
  criteria: CriterionId[]
  deadline: number
  submitted: boolean
  /**
   * Choices for the offered text criteria while this player answers (D-024 — the answering player's
   * own attempt is the one place the right answer is shown, hidden among five others). Null when the
   * server found none; the player can always type.
   */
  options: AnswerOptions | null
}

export interface PrivatePlayerState {
  version: number
  playerId: string
  isHost: boolean
  isDj: boolean
  /** This connection must execute playback commands (demo / manual modes). */
  isPlaybackController: boolean
  /** Can this player buzz right now (eligible + buzzer open). */
  canBuzz: boolean
  /** Why not, for UI messaging. */
  buzzBlockedReason: 'is_dj' | 'already_buzzed' | 'not_open' | 'answered_wrong' | null
  dj: PrivateDjState | null
  answer: PrivateAnswerState | null
  /**
   * This player's own submitted answers this round (shown back to them only). `awaitingVote`: near
   * misses the other players will vote on at the reveal.
   */
  myAttempts: Array<{ attemptId: string; answer: AnswerInput; awaitingVote: CriterionId[] }>
  /** During TRACK_REVEAL: own answers the game judged wrong that this player may still dispute. */
  disputable: Array<{ attemptId: string; criterion: CriterionId }>
}

export interface SpectatorState {
  spectatorId: string
  isPlaybackController: boolean
}
