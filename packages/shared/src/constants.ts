/**
 * Product-wide constants. Timing values are in milliseconds unless the name says otherwise.
 * Changing a timing constant changes game feel — keep docs/GAME_STATE_MACHINE.md in sync.
 */

export const PRODUCT_NAME = 'FIRSTBEAT'
export const PRODUCT_TAGLINE = 'Pick. Buzz. Win.'

/** Room codes avoid visually ambiguous characters (0/O, 1/I/L). 31^5 ≈ 28.6M combinations. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const ROOM_CODE_LENGTH = 5

export const MIN_PLAYERS_TO_START = 2
export const MAX_PLAYERS_PER_ROOM = 16
export const MAX_SPECTATORS_PER_ROOM = 8

export const PLAYER_NAME_MIN_LENGTH = 1
export const PLAYER_NAME_MAX_LENGTH = 20
export const ROOM_NAME_MAX_LENGTH = 40
export const ANSWER_FIELD_MAX_LENGTH = 120
export const SEARCH_QUERY_MAX_LENGTH = 80

/** Phase durations (server-authoritative). */
export const TIMING = {
  /** DJ_SELECTION: the "new DJ" announcement animation. */
  djAnnounceMs: 3_000,
  /** COUNTDOWN: 3 → 2 → 1, LISTENING starts when it ends. */
  countdownMs: 3_000,
  /** BUZZ_LOCKED: "<player> buzzed!" moment before answering starts. */
  buzzLockedMs: 1_500,
  /** ANSWER_VALIDATION: time the per-criterion result is shown before moving on. */
  answerResultMs: 2_500,
  /** ANSWER_VALIDATION: maximum time the DJ has to review an ambiguous answer. */
  djReviewTimeoutMs: 20_000,
  /** TRACK_REVEAL: how long the players can vote on a near-miss or disputed answer (D-024). */
  answerVoteMs: 12_000,
  /** Buzzer stays open this long after the clip ends. */
  buzzGraceAfterClipMs: 5_000,
  /** Minimum STEAL window, even if the clip already ended. */
  stealMinWindowMs: 8_000,
  /** TRACK_REVEAL display time. */
  trackRevealMs: 8_000,
  /** ROUND_COMPLETE leaderboard display time. */
  roundCompleteMs: 5_000,
  /** PREPARING_PLAYBACK timeout for automatic (device / API) playback. */
  preparePlaybackTimeoutMs: 15_000,
  /** PREPARING_PLAYBACK timeout for manual playback (a human cues the track). */
  prepareManualTimeoutMs: 90_000,
  /** After a play/resume command, the controller must report "playing" within this time. */
  playbackStartTimeoutMs: 6_000,
  /** Lead time between issuing a play command and the scheduled start, so devices can start in sync. */
  playbackLeadMs: 400,
  /** Host role migrates if the host stays disconnected this long. */
  hostDisconnectGraceMs: 30_000,
  /** In TRACK_SELECTION, an offline DJ triggers auto-selection after this long. */
  djDisconnectGraceMs: 10_000,
  /** Rooms with no connected participants are closed after this long. */
  emptyRoomTtlMs: 30 * 60_000,
} as const

export const RATE_LIMITS = {
  /** Max buzz events a single player may send per second (beyond this they are dropped). */
  buzzPerSecond: 5,
  /** Generic socket event budget per connection. */
  socketEventsPerSecond: 20,
  /** DJ search requests per 10 seconds. */
  searchPer10s: 8,
  /** Emoji reactions per player per 2 seconds (spamming is part of the fun, flooding is not). */
  reactionsPer2s: 6,
  /** Join/create attempts per IP per minute (HTTP). */
  joinPerMinute: 20,
} as const

/** The only emoji a player can send as a reaction (D-024). */
export const REACTION_EMOJIS = ['🔥', '😂', '👏', '😱', '🎉', '❤️', '🤯', '💃'] as const
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number]

export type TimingConfig = { -readonly [K in keyof typeof TIMING]: number }

/** Merge partial overrides (e.g. shortened timers for automated tests) with the defaults. */
export function resolveTiming(overrides?: Partial<TimingConfig>): TimingConfig {
  return { ...TIMING, ...overrides }
}

/** `djId` of every round in Auto DJ mode: not a player, so nobody sits out and everyone may buzz. */
export const AUTO_DJ_ID = 'auto-dj'
