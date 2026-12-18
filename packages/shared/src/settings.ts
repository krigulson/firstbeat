import { z } from 'zod'
import { CATEGORY_IDS, validateCategoryCombination } from './categories'
import { ROOM_NAME_MAX_LENGTH } from './constants'
import { displayText } from './text'

export const CRITERION_IDS = ['title', 'artist', 'year'] as const
export type CriterionId = (typeof CRITERION_IDS)[number]

export const DJ_ROTATION_RULES = ['winner_takes_dj', 'first_correct', 'round_robin', 'random'] as const
export type DjRotationRule = (typeof DJ_ROTATION_RULES)[number]

/**
 * automatic  – the Answer Engine decides; ambiguous ("close") answers are rejected.
 * dj_review  – ambiguous answers are shown to the current DJ (who knows the track and is not
 *              competing this round) to accept or reject. The DJ rotates, so no permanent moderator.
 */
/**
 * players – a player is the round's DJ and picks the song (rotating, see DJ_ROTATION_RULES).
 * auto    – "Auto DJ": the game picks every song from the room's categories and ALL players guess.
 *           Needs playback that no player operates (demo or spotify), since a person playing the song
 *           would know the answer.
 */
export const DJ_MODES = ['players', 'auto'] as const
export type DjMode = (typeof DJ_MODES)[number]

/**
 * categories – songs are found by the room's categories (Spotify search / curated catalog).
 * playlists  – songs come from the host's own Spotify playlists (Spotify playback only). Which
 *              playlists is kept on the server, not in the public settings (D-023).
 */
export const SONG_SOURCES = ['categories', 'playlists'] as const
export type SongSource = (typeof SONG_SOURCES)[number]

/**
 * type  – players type their answer (or pick from options) on the phone.
 * aloud – "Ütle valjusti" (D-024): the buzzing player says the answer out loud in the room; at the
 *         reveal everybody votes per criterion whether it was right. One answer per round, no steals.
 */
export const ANSWER_STYLES = ['type', 'aloud'] as const
export type AnswerStyle = (typeof ANSWER_STYLES)[number]

export const VALIDATION_MODES = ['automatic', 'dj_review'] as const
export type ValidationMode = (typeof VALIDATION_MODES)[number]

/**
 * demo    – synthesized placeholder audio generated in the browser. NOT the real recording.
 *           For development, testing and trying the game out.
 * manual  – the DJ plays the real track from any source on the shared speaker
 *           (e.g. their own music app via Spotify Connect / AirPlay / Bluetooth). FIRSTBEAT tells
 *           the DJ where to cue and when to play/pause. No provider API is involved.
 * spotify – Spotify-controlled playback. Disabled unless explicitly authorized
 *           (see docs/SPOTIFY_FEASIBILITY.md).
 */
export const PLAYBACK_MODES = ['demo', 'manual', 'spotify'] as const
export type PlaybackMode = (typeof PLAYBACK_MODES)[number]

export const CATALOG_SOURCES = ['builtin', 'spotify'] as const
export type CatalogSource = (typeof CATALOG_SOURCES)[number]

const criterionSettingSchema = z.object({
  enabled: z.boolean(),
  points: z.number().int().min(1).max(50),
})

export const roomSettingsSchema = z
  .object({
    roomName: displayText(1, ROOM_NAME_MAX_LENGTH),
    categoryIds: z.array(z.enum(CATEGORY_IDS)).min(1),
    rounds: z.number().int().min(1).max(50),
    clipDurationSec: z.number().int().min(5).max(30),
    answerTimeSec: z.number().int().min(5).max(60),
    trackSelectionTimeSec: z.number().int().min(10).max(120),
    criteria: z.object({
      title: criterionSettingSchema,
      artist: criterionSettingSchema,
      year: criterionSettingSchema,
    }),
    djRotation: z.enum(DJ_ROTATION_RULES),
    djMode: z.enum(DJ_MODES),
    songSource: z.enum(SONG_SOURCES),
    answerStyle: z.enum(ANSWER_STYLES),
    validationMode: z.enum(VALIDATION_MODES),
    /** ±years accepted for the release year criterion. */
    yearTolerance: z.number().int().min(0).max(5),
    stealingEnabled: z.boolean(),
    /**
     * false – a player may buzz at most once per round.
     * true  – a player who answered wrong may buzz again in a steal, but only for criteria
     *         they have not already answered wrong.
     */
    rebuzzAfterWrong: z.boolean(),
    /** Points deducted for a submission where every attempted criterion was wrong. 0 = disabled. */
    wrongAnswerPenalty: z.number().int().min(0).max(20),
    speedBonus: z.object({
      enabled: z.boolean(),
      maxPoints: z.number().int().min(1).max(20),
    }),
    /** Random clip start inside the track (Music Intelligence Engine) vs. a fixed early offset. */
    randomClipStart: z.boolean(),
    playbackMode: z.enum(PLAYBACK_MODES),
    catalogSource: z.enum(CATALOG_SOURCES),
  })
  .superRefine((s, ctx) => {
    const combo = validateCategoryCombination(s.categoryIds)
    if (!combo.ok) {
      ctx.addIssue({ code: 'custom', path: ['categoryIds'], message: combo.error })
    }
    if (!s.criteria.title.enabled && !s.criteria.artist.enabled && !s.criteria.year.enabled) {
      ctx.addIssue({ code: 'custom', path: ['criteria'], message: 'NO_CRITERIA_ENABLED' })
    }
    if (s.songSource === 'playlists' && s.playbackMode !== 'spotify') {
      ctx.addIssue({ code: 'custom', path: ['songSource'], message: 'PLAYLISTS_NEED_SPOTIFY' })
    }
    if (s.djMode === 'auto' && s.playbackMode === 'manual') {
      ctx.addIssue({ code: 'custom', path: ['djMode'], message: 'AUTO_DJ_NEEDS_AUTOMATIC_PLAYBACK' })
    }
  })

export type RoomSettings = z.infer<typeof roomSettingsSchema>

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  roomName: 'FIRSTBEAT',
  categoryIds: ['free'],
  rounds: 20,
  clipDurationSec: 10,
  answerTimeSec: 15,
  trackSelectionTimeSec: 30,
  criteria: {
    title: { enabled: true, points: 10 },
    artist: { enabled: true, points: 5 },
    year: { enabled: true, points: 5 },
  },
  djRotation: 'winner_takes_dj',
  djMode: 'players',
  songSource: 'categories',
  answerStyle: 'type',
  validationMode: 'dj_review',
  yearTolerance: 0,
  stealingEnabled: true,
  rebuzzAfterWrong: false,
  wrongAnswerPenalty: 0,
  speedBonus: { enabled: false, maxPoints: 5 },
  randomClipStart: true,
  playbackMode: 'manual',
  catalogSource: 'builtin',
}

/** Settings patch accepted from the host (deep-partial for nested objects). */
export const roomSettingsPatchSchema = z
  .object({
    roomName: displayText(1, ROOM_NAME_MAX_LENGTH),
    categoryIds: z.array(z.enum(CATEGORY_IDS)).min(1),
    rounds: z.number().int().min(1).max(50),
    clipDurationSec: z.number().int().min(5).max(30),
    answerTimeSec: z.number().int().min(5).max(60),
    trackSelectionTimeSec: z.number().int().min(10).max(120),
    criteria: z
      .object({
        title: criterionSettingSchema.partial(),
        artist: criterionSettingSchema.partial(),
        year: criterionSettingSchema.partial(),
      })
      .partial(),
    djRotation: z.enum(DJ_ROTATION_RULES),
    djMode: z.enum(DJ_MODES),
    songSource: z.enum(SONG_SOURCES),
    answerStyle: z.enum(ANSWER_STYLES),
    validationMode: z.enum(VALIDATION_MODES),
    yearTolerance: z.number().int().min(0).max(5),
    stealingEnabled: z.boolean(),
    rebuzzAfterWrong: z.boolean(),
    wrongAnswerPenalty: z.number().int().min(0).max(20),
    speedBonus: z.object({ enabled: z.boolean(), maxPoints: z.number().int().min(1).max(20) }).partial(),
    randomClipStart: z.boolean(),
    playbackMode: z.enum(PLAYBACK_MODES),
    catalogSource: z.enum(CATALOG_SOURCES),
  })
  .partial()
  .strict()

export type RoomSettingsPatch = z.infer<typeof roomSettingsPatchSchema>

/**
 * Settings the host may change DURING a game (from the next clip / answer / selection on):
 * clip length, answer time, DJ selection time and the number of rounds.
 */
export const liveSettingsPatchSchema = z
  .object({
    clipDurationSec: z.number().int().min(5).max(30),
    answerTimeSec: z.number().int().min(5).max(60),
    trackSelectionTimeSec: z.number().int().min(10).max(120),
    rounds: z.number().int().min(1).max(50),
  })
  .partial()
  .strict()
export type LiveSettingsPatch = z.infer<typeof liveSettingsPatchSchema>

/** Applies a validated patch and re-validates the result. Returns null if the result is invalid. */
export function applySettingsPatch(current: RoomSettings, patch: RoomSettingsPatch): RoomSettings | null {
  const merged = {
    ...current,
    ...patch,
    criteria: {
      title: { ...current.criteria.title, ...patch.criteria?.title },
      artist: { ...current.criteria.artist, ...patch.criteria?.artist },
      year: { ...current.criteria.year, ...patch.criteria?.year },
    },
    speedBonus: { ...current.speedBonus, ...patch.speedBonus },
  }
  const parsed = roomSettingsSchema.safeParse(merged)
  return parsed.success ? parsed.data : null
}

export function enabledCriteria(settings: RoomSettings): CriterionId[] {
  return CRITERION_IDS.filter((c) => settings.criteria[c].enabled)
}
