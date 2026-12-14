import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ROOM_SETTINGS,
  applySettingsPatch,
  computeClockSample,
  createSeededRng,
  djSelectTrackSchema,
  estimateClockOffset,
  matchesCategories,
  playerProfileSchema,
  roomCodeSchema,
  roomSettingsSchema,
  sanitizeDisplayText,
  shuffle,
  validateCategoryCombination,
} from '../src'

const track = (year: number | null, genres: string[] = [], regions: string[] = [], themes: string[] = []) =>
  ({ originalYear: year, tags: { genres, regions, themes } }) as Parameters<typeof matchesCategories>[0]

describe('categories', () => {
  it('validates combinations', () => {
    expect(validateCategoryCombination(['estonian', '1990s'])).toEqual({ ok: true })
    expect(validateCategoryCombination(['free', '1990s'])).toEqual({ ok: false, error: 'EXCLUSIVE_COMBINED' })
    expect(validateCategoryCombination([])).toEqual({ ok: false, error: 'EMPTY' })
    expect(validateCategoryCombination(['pop', 'pop'])).toEqual({ ok: false, error: 'DUPLICATE' })
    expect(validateCategoryCombination(['nope'])).toEqual({ ok: false, error: 'UNKNOWN_CATEGORY' })
  })

  it('ORs within a kind and ANDs across kinds', () => {
    expect(matchesCategories(track(1995, [], ['estonian']), ['estonian', '1990s'])).toBe(true)
    expect(matchesCategories(track(2005, [], ['estonian']), ['estonian', '1990s'])).toBe(false)
    expect(matchesCategories(track(1985), ['1980s', '1990s'])).toBe(true)
    expect(matchesCategories(track(2003, ['country']), ['country', '2000s'])).toBe(true)
    expect(matchesCategories(track(2003, ['pop']), ['country', '2000s'])).toBe(false)
  })

  it('never matches a decade when the year is unknown', () => {
    expect(matchesCategories(track(null), ['1990s'])).toBe(false)
    expect(matchesCategories(track(null), ['free'])).toBe(true)
  })
})

describe('settings', () => {
  it('defaults are valid and match the product spec', () => {
    expect(roomSettingsSchema.safeParse(DEFAULT_ROOM_SETTINGS).success).toBe(true)
    expect(DEFAULT_ROOM_SETTINGS.rounds).toBe(20)
    expect(DEFAULT_ROOM_SETTINGS.clipDurationSec).toBe(10)
    expect(DEFAULT_ROOM_SETTINGS.trackSelectionTimeSec).toBe(30)
    expect(DEFAULT_ROOM_SETTINGS.answerTimeSec).toBe(15)
    expect(DEFAULT_ROOM_SETTINGS.criteria.title.points).toBe(10)
    expect(DEFAULT_ROOM_SETTINGS.djRotation).toBe('winner_takes_dj')
    expect(DEFAULT_ROOM_SETTINGS.speedBonus.enabled).toBe(false)
    expect(DEFAULT_ROOM_SETTINGS.wrongAnswerPenalty).toBe(0)
    expect(DEFAULT_ROOM_SETTINGS.stealingEnabled).toBe(true)
  })

  it('applies nested patches and rejects invalid results', () => {
    const next = applySettingsPatch(DEFAULT_ROOM_SETTINGS, { criteria: { year: { enabled: false } }, rounds: 5 })
    expect(next?.criteria.year).toEqual({ enabled: false, points: 5 })
    expect(next?.rounds).toBe(5)
    const none = applySettingsPatch(DEFAULT_ROOM_SETTINGS, {
      criteria: { title: { enabled: false }, artist: { enabled: false }, year: { enabled: false } },
    })
    expect(none).toBeNull()
    expect(applySettingsPatch(DEFAULT_ROOM_SETTINGS, { categoryIds: ['free', 'pop'] })).toBeNull()
  })
})

describe('schemas', () => {
  it('normalizes room codes', () => {
    expect(roomCodeSchema.parse(' q7f-8k ')).toBe('Q7F8K')
    expect(roomCodeSchema.safeParse('Q0F8K').success).toBe(false) // 0 is not in the alphabet
  })

  it('sanitizes display names', () => {
    expect(sanitizeDisplayText('  Karl\u0000‮  the\n DJ ')).toBe('Karl the DJ')
    const parsed = playerProfileSchema.safeParse({ name: '​​', avatar: { emoji: '🎧', hue: 10 } })
    expect(parsed.success).toBe(false)
  })

  it('accepts long built-in track ids as DJ candidates (E2E regression)', () => {
    const candidateId = 'builtin:elton-john-rocket-man-i-think-its-going-to-be-a-long-long-time'
    expect(candidateId.length).toBeGreaterThan(64)
    expect(djSelectTrackSchema.safeParse({ candidateId }).success).toBe(true)
    expect(djSelectTrackSchema.safeParse({ candidateId: 'x'.repeat(161) }).success).toBe(false)
  })
})

describe('time', () => {
  it('estimates offset from low-RTT samples', () => {
    const samples = [computeClockSample(1000, 6050, 1100), computeClockSample(2000, 7010, 2020), computeClockSample(3000, 8300, 3600)]
    const est = estimateClockOffset(samples)
    expect(est?.rtt).toBe(20)
    expect(est?.offset).toBeGreaterThan(4980)
    expect(est?.offset).toBeLessThan(5010)
  })
})

describe('random', () => {
  it('is deterministic for a seed', () => {
    expect(shuffle(createSeededRng(42), [1, 2, 3, 4, 5])).toEqual(shuffle(createSeededRng(42), [1, 2, 3, 4, 5]))
  })
})

describe('text sanitization (security review #8)', () => {
  it('sanitizes room names and rejects invisible-only names', async () => {
    const { roomSettingsPatchSchema, isEmojiAvatar, playbackReportSchema } = await import('../src')
    const rlo = String.fromCodePoint(0x202e)
    const zwsp = String.fromCodePoint(0x200b)
    expect(roomSettingsPatchSchema.parse({ roomName: `Party${rlo}evil${zwsp}\u0000` }).roomName).toBe('Partyevil')
    expect(roomSettingsPatchSchema.safeParse({ roomName: `${zwsp}${zwsp}` }).success).toBe(false)
    for (const ok of ['🎧', '⚡', '⭐', '🦄', '👩‍🎤', '🇪🇪', '👍🏽']) expect(isEmojiAvatar(ok), ok).toBe(true)
    for (const bad of ['x', '<b>x</b>', `${rlo}🎧`, '\u0007', '🎧 ', '']) expect(isEmojiAvatar(bad), bad).toBe(false)
    const base = { commandId: 'c1', roundNumber: 1, status: 'error' as const }
    expect(playbackReportSchema.safeParse({ ...base, errorCode: 'autoplay_blocked' }).success).toBe(true)
    expect(playbackReportSchema.safeParse({ ...base, errorCode: '<img src=x>' }).success).toBe(false)
  })
})
