import { createSeededRng, matchesCategories } from '@firstbeat/shared'
import type { CategoryId, Track } from '@firstbeat/shared'
import { describe, expect, it } from 'vitest'
import { BUILTIN_TRACKS, createBuiltinCatalog, normalizeSearchText } from '../src'
import { song } from '../src/catalog/define'

const catalog = createBuiltinCatalog()

describe('createBuiltinCatalog — capabilities and availability', () => {
  it('declares honest capabilities', () => {
    expect(catalog.source).toBe('builtin')
    expect(catalog.capabilities()).toEqual({
      search: true,
      suggestions: true,
      playlists: false,
      artwork: false,
      filters: {
        decade: 'reliable',
        genre: 'approximate',
        region: 'approximate',
        theme: 'approximate',
      },
      originalReleaseYear: 'reliable',
      durations: true,
    })
  })

  it('returns a fresh capabilities object each time', () => {
    const caps = catalog.capabilities()
    caps.filters.decade = 'unsupported'
    expect(catalog.capabilities().filters.decade).toBe('reliable')
  })

  it('is available, unless empty', async () => {
    expect(await catalog.availability()).toEqual({ available: true })
    const empty = createBuiltinCatalog({ tracks: [] })
    expect(await empty.availability()).toMatchObject({ available: false, reason: 'not_configured' })
  })
})

describe('createBuiltinCatalog — categorySupport', () => {
  it('reports counts and the worst filter reliability', () => {
    expect(catalog.categorySupport(['free'])).toEqual({
      supported: true,
      reliability: 'reliable',
      estimatedTrackCount: BUILTIN_TRACKS.length,
    })
    expect(catalog.categorySupport(['1990s'])).toMatchObject({
      supported: true,
      reliability: 'reliable',
    })
    const combo = catalog.categorySupport(['estonian', '1990s'])
    expect(combo.supported).toBe(true)
    expect(combo.reliability).toBe('approximate')
    expect(combo.estimatedTrackCount).toBe(
      BUILTIN_TRACKS.filter((t) => matchesCategories(t, ['estonian', '1990s'])).length,
    )
  })

  it('does not support custom playlists', () => {
    expect(catalog.categorySupport(['custom'])).toEqual({
      supported: false,
      reliability: 'unsupported',
      estimatedTrackCount: null,
    })
  })

  it('rejects invalid combinations', () => {
    expect(catalog.categorySupport(['free', 'pop']).supported).toBe(false)
    expect(catalog.categorySupport([]).supported).toBe(false)
  })

  it('reports unsupported when no track matches', () => {
    const tiny = createBuiltinCatalog({ tracks: [song('Song', 'Artist', 1999, '3:00', ['pop'])] })
    expect(tiny.categorySupport(['rock'])).toEqual({
      supported: false,
      reliability: 'approximate',
      estimatedTrackCount: 0,
    })
  })
})

describe('createBuiltinCatalog — suggest', () => {
  const request = (
    categoryIds: CategoryId[],
    seed = 1,
    excludeTrackIds: string[] = [],
    limit = 6,
  ) => ({
    categoryIds,
    excludeTrackIds,
    limit,
    rng: createSeededRng(seed),
  })

  it('returns random eligible tracks up to the limit', async () => {
    const res = await catalog.suggest(request(['estonian', '2010s']))
    expect(res).toHaveLength(6)
    for (const t of res) expect(matchesCategories(t, ['estonian', '2010s'])).toBe(true)
    expect(new Set(res.map((t) => t.id)).size).toBe(6)
  })

  it('is deterministic for a seed and varies across seeds', async () => {
    const a = await catalog.suggest(request(['pop'], 9))
    const b = await catalog.suggest(request(['pop'], 9))
    const c = await catalog.suggest(request(['pop'], 10))
    expect(a.map((t) => t.id)).toEqual(b.map((t) => t.id))
    expect(a.map((t) => t.id)).not.toEqual(c.map((t) => t.id))
  })

  it('excludes already played tracks', async () => {
    const all = BUILTIN_TRACKS.filter((t) => matchesCategories(t, ['estonian', '1990s']))
    const played = all.slice(0, all.length - 1).map((t) => t.id)
    const res = await catalog.suggest(request(['estonian', '1990s'], 3, played))
    expect(res.map((t) => t.id)).toEqual([all[all.length - 1]!.id])
  })

  it('prefers different primary artists in one batch', async () => {
    for (let seed = 0; seed < 20; seed++) {
      const res = await catalog.suggest(request(['free'], seed, [], 8))
      const artists = res.map((t) => normalizeSearchText(t.artists[0]!))
      expect(new Set(artists).size).toBe(artists.length)
    }
  })

  it('fills up with repeated artists when the pool is small', async () => {
    const tracks = [
      song('A', 'Same Artist', 2001, '3:00', ['pop']),
      song('B', 'Same Artist', 2002, '3:00', ['pop']),
      song('C', 'Other Artist', 2003, '3:00', ['pop']),
    ]
    const small = createBuiltinCatalog({ tracks })
    const res = await small.suggest(request(['pop'], 1, [], 5))
    expect(res.map((t) => t.title).sort()).toEqual(['A', 'B', 'C'])
  })

  it('returns nothing for custom, invalid combinations or a zero limit', async () => {
    expect(await catalog.suggest(request(['custom']))).toEqual([])
    expect(await catalog.suggest(request(['free', 'pop']))).toEqual([])
    expect(await catalog.suggest(request(['pop'], 1, [], 0))).toEqual([])
  })

  it('returns copies that cannot mutate the catalog', async () => {
    const [first] = await catalog.suggest(request(['free'], 4, [], 1))
    first!.artists.push('Mallory')
    first!.title = 'changed'
    const again = await catalog.getTrack(first!.id)
    expect(again!.title).not.toBe('changed')
    expect(again!.artists).not.toContain('Mallory')
  })
})

describe('createBuiltinCatalog — search', () => {
  const search = (
    query: string,
    extra: Partial<{ categoryIds: CategoryId[]; excludeTrackIds: string[]; limit: number }> = {},
  ) => catalog.search({ query, excludeTrackIds: [], limit: 10, ...extra })
  const titles = (tracks: Track[]) => tracks.map((t) => t.title)

  it('is diacritic- and case-insensitive', async () => {
    expect(titles(await search('randajad'))).toContain('Rändajad')
    expect((await search('KAARIJA')).map((t) => t.artists[0])).toContain('Käärijä')
    expect(titles(await search('celine dion my heart'))).toContain('My Heart Will Go On')
    expect(titles(await search('Måneskin'))).toContain('Zitti e buoni')
  })

  it('ranks an exact title match first', async () => {
    const res = await search('Bohemian Rhapsody')
    expect(res[0]!.title).toBe('Bohemian Rhapsody')
  })

  it('matches words across title and artist', async () => {
    expect(titles(await search('queen bohemian'))).toEqual(['Bohemian Rhapsody'])
  })

  it('matches aliases', async () => {
    expect(titles(await search('country roads'))).toContain('Take Me Home, Country Roads')
    expect(titles(await search('ACDC'))).toContain('Highway to Hell')
    expect(titles(await search('simon and garfunkel'))).toContain('Mrs. Robinson')
  })

  it('ignores apostrophes and punctuation', async () => {
    expect(titles(await search('dont stop me now'))).toContain("Don't Stop Me Now")
    expect(titles(await search('Y.M.C.A'))).toContain('Y.M.C.A.')
  })

  it('restricts to categories, excludes ids and respects the limit', async () => {
    const estonianOnly = await search('love', { categoryIds: ['estonian'] })
    for (const t of estonianOnly) expect(t.tags.regions).toContain('estonian')
    expect(titles(estonianOnly)).toContain('What Love Is')

    const first = (await search('Bohemian Rhapsody'))[0]!
    expect(
      (await search('Bohemian Rhapsody', { excludeTrackIds: [first.id] })).map((t) => t.id),
    ).not.toContain(first.id)
    expect(await search('love', { limit: 3 })).toHaveLength(3)
    expect(await search('love', { limit: 1_000 })).not.toHaveLength(0)
  })

  it('returns nothing for blank or unmatched queries', async () => {
    expect(await search('   ')).toEqual([])
    expect(await search('?!')).toEqual([])
    expect(await search('zzzzqqqqxxxx')).toEqual([])
  })
})

describe('createBuiltinCatalog — getTrack', () => {
  it('finds tracks by id and returns null otherwise', async () => {
    const t = BUILTIN_TRACKS[0]!
    expect(await catalog.getTrack(t.id)).toEqual(t)
    expect(await catalog.getTrack('builtin:does-not-exist')).toBeNull()
  })

  it('is isolated from later mutation of the input array', async () => {
    const tracks = [song('Original', 'Artist', 2000, '3:00', ['pop'])]
    const c = createBuiltinCatalog({ tracks })
    tracks[0]!.title = 'Mutated'
    expect((await c.getTrack(tracks[0]!.id))!.title).toBe('Original')
  })
})
