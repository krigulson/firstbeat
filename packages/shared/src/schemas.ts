/**
 * Runtime validation for every client-supplied payload. The server MUST parse incoming
 * payloads with these schemas before acting on them.
 */
import { z } from 'zod'
import {
  ANSWER_FIELD_MAX_LENGTH,
  PLAYER_NAME_MAX_LENGTH,
  PLAYER_NAME_MIN_LENGTH,
  REACTION_EMOJIS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SEARCH_QUERY_MAX_LENGTH,
} from './constants'
import { CRITERION_IDS, roomSettingsPatchSchema } from './settings'
import { displayText, isEmojiAvatar, sanitizeDisplayText } from './text'

export const roomCodeSchema = z
  .string()
  .transform((s) => s.toUpperCase().replace(/\s|-/g, ''))
  .pipe(
    z
      .string()
      .length(ROOM_CODE_LENGTH)
      .refine((s) => [...s].every((ch) => ROOM_CODE_ALPHABET.includes(ch)), 'INVALID_CODE'),
  )

export const avatarSchema = z.object({
  emoji: z.string().min(1).max(16).refine(isEmojiAvatar, 'INVALID_EMOJI'),
  hue: z.number().int().min(0).max(359),
})

export const playerProfileSchema = z.object({
  name: displayText(PLAYER_NAME_MIN_LENGTH, PLAYER_NAME_MAX_LENGTH),
  avatar: avatarSchema,
})

/** A Spotify playlist id (base-62, 22 chars) with its display name. */
export const roomPlaylistSchema = z.object({
  id: z.string().regex(/^[0-9A-Za-z]{22}$/),
  name: displayText(1, 100),
})
/** At most this many playlists per room. */
export const MAX_ROOM_PLAYLISTS = 5
export const roomPlaylistsSchema = z.array(roomPlaylistSchema).max(MAX_ROOM_PLAYLISTS)

export const createRoomRequestSchema = z.object({
  profile: playerProfileSchema,
  settings: roomSettingsPatchSchema.optional(),
  playlists: roomPlaylistsSchema.optional(),
})

export const joinRoomRequestSchema = z.object({
  profile: playerProfileSchema,
  resumeToken: z.string().min(16).max(256).optional(),
})

const id = z.string().min(1).max(64)

export const kickSchema = z.object({ playerId: id })
export const transferHostSchema = z.object({ playerId: id })
export const setPlaybackControllerSchema = z.object({ participantId: id })

export const djSearchSchema = z.object({ query: displayText(1, SEARCH_QUERY_MAX_LENGTH) })

export const customTrackSchema = z.object({
  title: displayText(1, ANSWER_FIELD_MAX_LENGTH),
  artist: displayText(1, ANSWER_FIELD_MAX_LENGTH),
  year: z.number().int().min(1900).max(2100).nullable(),
})

/**
 * Track ids embed a slug of artist + title (`builtin:elton-john-rocket-man-i-think-its-going-to-be-…`),
 * so they can be longer than the generated ids above.
 */
const trackId = z.string().min(1).max(160)

export const djSelectTrackSchema = z.union([
  z.object({ candidateId: trackId }).strict(),
  z.object({ custom: customTrackSchema }).strict(),
  z.object({ queuedTrackId: trackId }).strict(),
])
export const queueSearchSchema = z.object({ query: displayText(1, SEARCH_QUERY_MAX_LENGTH) }).strict()
export const queueAddSchema = z.object({ candidateId: trackId }).strict()
export const queueRemoveSchema = z.object({ trackId }).strict()

export const djReviewSchema = z.object({ reviewId: id, accept: z.boolean() })
export const reactionSchema = z.object({ emoji: z.enum(REACTION_EMOJIS) }).strict()
export const answerVoteSchema = z.object({ voteId: id, accept: z.boolean() }).strict()
export const answerDisputeSchema = z.object({ attemptId: id, criterion: z.enum(CRITERION_IDS) }).strict()

export const buzzSchema = z.object({ windowId: id, buzzId: id })

const answerField = z.string().max(ANSWER_FIELD_MAX_LENGTH).transform(sanitizeDisplayText)

export const answerSubmitSchema = z.object({
  attemptId: id,
  answer: z
    .object({
      title: answerField.optional(),
      artist: answerField.optional(),
      year: z.string().max(8).transform(sanitizeDisplayText).optional(),
    })
    .strict(),
})

export const clockPingSchema = z.object({ clientSentAt: z.number().finite() })

export const playbackReportSchema = z.object({
  commandId: id,
  roundNumber: z.number().int().min(0).max(1000),
  status: z.enum(['ready', 'playing', 'paused', 'stopped', 'error']),
  positionMs: z.number().min(0).max(10 * 60_000).optional(),
  /** Machine code such as 'autoplay_blocked'; restricted so it can be shown publicly. */
  errorCode: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/).optional(),
})
