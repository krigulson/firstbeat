import { CATEGORY_IDS, matchesCategories } from '@firstbeat/shared'
import type { CategoryId, GenreId, RegionId, ThemeId } from '@firstbeat/shared'
import { describe, expect, it } from 'vitest'
import { BUILTIN_TRACKS, normalizeSearchText } from '../src'
import { parseDuration, slugify } from '../src/catalog/define'

const GENRES: readonly GenreId[] = ['pop', 'rock', 'country', 'dance', 'hiphop']
const REGIONS: readonly RegionId[] = ['estonian']
const THEMES: readonly ThemeId[] = ['eurovision', 'christmas', 'soundtracks']

const eligible = (ids: CategoryId[]) => BUILTIN_TRACKS.filter((t) => matchesCategories(t, ids))

describe('built-in catalog data', () => {
  it('has a substantial number of tracks', () => {
    expect(BUILTIN_TRACKS.length).toBeGreaterThanOrEqual(350)
  })

  it('has unique, well-formed ids', () => {
    const ids = BUILTIN_TRACKS.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const t of BUILTIN_TRACKS) {
      expect(t.id).toMatch(/^builtin:[a-z0-9]+(-[a-z0-9]+)*$/)
      expect(t.id).toBe(`builtin:${t.providerTrackId}`)
      expect(t.provider).toBe('builtin')
    }
  })

  it('does not list the same song twice under different ids', () => {
    const keys = BUILTIN_TRACKS.map(
      (t) => `${normalizeSearchText(t.artists[0] ?? '')}|${normalizeSearchText(t.title)}`,
    )
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('has clean text fields', () => {
    for (const t of BUILTIN_TRACKS) {
      for (const text of [t.title, ...t.artists, ...t.titleAliases, ...t.artistAliases]) {
        expect(text.length, t.id).toBeGreaterThan(0)
        expect(text, t.id).toBe(text.trim())
        expect(text, t.id).not.toMatch(/\s{2,}/)
      }
      expect(t.artists.length, t.id).toBeGreaterThan(0)
      // Aliases are only kept when they differ after normalization.
      const titleKeys = [t.title, ...t.titleAliases].map(normalizeSearchText)
      expect(new Set(titleKeys).size, t.id).toBe(titleKeys.length)
      const artistKeys = [...t.artists, ...t.artistAliases].map(normalizeSearchText)
      expect(new Set(artistKeys).size, t.id).toBe(artistKeys.length)
    }
  })

  it('has plausible original release years and durations', () => {
    for (const t of BUILTIN_TRACKS) {
      expect(Number.isInteger(t.originalYear), t.id).toBe(true)
      expect(t.originalYear!, t.id).toBeGreaterThanOrEqual(1950)
      expect(t.originalYear!, t.id).toBeLessThanOrEqual(2026)
      expect(t.durationMs!, t.id).toBeGreaterThanOrEqual(60_000)
      expect(t.durationMs!, t.id).toBeLessThanOrEqual(15 * 60_000)
    }
  })

  it('describes curated originals without artwork or provider attribution', () => {
    for (const t of BUILTIN_TRACKS) {
      expect(t.version).toBe('original')
      expect(t.yearSource).toBe('curated')
      expect(['reliable', 'approximate']).toContain(t.yearReliability)
      expect(t.artworkUrl).toBeNull()
      expect(t.attribution).toBeNull()
    }
  })

  it('only marks Eurovision national-final entries as approximate', () => {
    const approximate = BUILTIN_TRACKS.filter((t) => t.yearReliability === 'approximate')
    expect(approximate.length).toBeGreaterThan(0)
    for (const t of approximate) {
      expect(t.tags.regions, t.id).toContain('estonian')
      expect(t.tags.themes, t.id).toContain('eurovision')
    }
  })

  it('uses only valid, de-duplicated tags', () => {
    for (const t of BUILTIN_TRACKS) {
      for (const g of t.tags.genres) expect(GENRES).toContain(g)
      for (const r of t.tags.regions) expect(REGIONS).toContain(r)
      for (const th of t.tags.themes) expect(THEMES).toContain(th)
      expect(new Set(t.tags.genres).size).toBe(t.tags.genres.length)
      expect(new Set(t.tags.themes).size).toBe(t.tags.themes.length)
    }
  })

  it('has at least 15 eligible tracks in every filterable category', () => {
    for (const id of CATEGORY_IDS) {
      if (id === 'free' || id === 'custom') continue
      expect(eligible([id]).length, id).toBeGreaterThanOrEqual(15)
    }
  })

  it('covers Estonian songs well', () => {
    expect(eligible(['estonian']).length).toBeGreaterThanOrEqual(35)
  })

  it('supports sensible category combinations', () => {
    expect(eligible(['estonian', '1990s']).length).toBeGreaterThan(0)
    expect(eligible(['country', '2000s']).length).toBeGreaterThan(0)
    expect(eligible(['dance', '2010s']).length).toBeGreaterThan(0)
    expect(eligible(['estonian', 'eurovision', '2000s']).length).toBeGreaterThan(0)
    expect(eligible(['christmas', '1980s']).length).toBeGreaterThan(0)
    expect(eligible(['soundtracks', '1980s', '1990s']).length).toBeGreaterThan(0)
  })
})

describe('catalog authoring helpers', () => {
  it('parses m:ss durations', () => {
    expect(parseDuration('3:51')).toBe(231_000)
    expect(parseDuration('14:36')).toBe(876_000)
    expect(() => parseDuration('3:5')).toThrow()
    expect(() => parseDuration('3:61')).toThrow()
  })

  it('slugifies with diacritics and punctuation removed', () => {
    expect(slugify('Måneskin Zitti e buoni')).toBe('maneskin-zitti-e-buoni')
    expect(slugify("Guns N' Roses Sweet Child o' Mine")).toBe('guns-n-roses-sweet-child-o-mine')
    expect(slugify('Simon & Garfunkel Mrs. Robinson')).toBe('simon-and-garfunkel-mrs-robinson')
    expect(slugify('Brødrene Olsen')).toBe('brodrene-olsen')
  })
})
