/**
 * Runtime validation for every client-supplied payload. The server MUST parse incoming
 * payloads with these schemas before acting on them.
 */
import { z } from 'zod'
import {
  ANSWER_FIELD_MAX_LENGTH,
  PLAYER_NAME_MAX_LENGTH,
  PLAYER_NAME_MIN_LENGTH,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  SEARCH_QUERY_MAX_LENGTH,
} from './constants'
import { roomSettingsPatchSchema } from './settings'

/** Control, zero-width, and bidi-override characters stripped from user display text. */
const UNSAFE_TEXT_CHARS = new RegExp(
  [
    [0x0000, 0x001f],
    [0x007f, 0x009f],
    [0x200b, 0x200f],
    [0x2028, 0x202e],
    [0x2066, 0x2069],
  ]
    .map(([a, b]) => `[\\u{${a!.toString(16)}}-\\u{${b!.toString(16)}}]`)
    .join("|"),
  "gu",
)

/** Strip control characters and collapse whitespace. */
export function sanitizeDisplayText(value: string): string {
  return value.replace(UNSAFE_TEXT_CHARS, "").replace(/\s+/g, " ").trim()
}

const displayText = (min: number, max: number) =>
  z
    .string()
    .transform(sanitizeDisplayText)
    .pipe(z.string().min(min).max(max))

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
  emoji: z.string().min(1).max(16),
  hue: z.number().int().min(0).max(359),
})

export const playerProfileSchema = z.object({
  name: displayText(PLAYER_NAME_MIN_LENGTH, PLAYER_NAME_MAX_LENGTH),
  avatar: avatarSchema,
})

export const createRoomRequestSchema = z.object({
  profile: playerProfileSchema,
  settings: roomSettingsPatchSchema.optional(),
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

export const djSelectTrackSchema = z.union([
  z.object({ candidateId: id }).strict(),
  z.object({ custom: customTrackSchema }).strict(),
])

export const djReviewSchema = z.object({ reviewId: id, accept: z.boolean() })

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
  errorCode: z.string().max(64).optional(),
})
