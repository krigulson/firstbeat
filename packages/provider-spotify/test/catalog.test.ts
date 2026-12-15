import { createSeededRng } from '@firstbeat/shared'
import type { CategoryId, Track } from '@firstbeat/shared'
import { describe, expect, it } from 'vitest'
import { SpotifyApiError, createSpotifyCatalog, parseSpotifyTrack } from '../src'
import {
  FakeFetch,
  ManualClock,
  enabledConfig,
  json,
  spotifyTrackJson,
  staticTokens,
} from './helpers'

const SEARCH = 'https://api.spotify.com/v1/search'
const TRACK_ID = '4u7EnebtmKWzUH433cf5Qv'

function setup(options: { tokens?: ReturnType<typeof staticTokens>; onQuery?: (i: { q: string; results: number }) => void } = {}) {
  const tokens = options.tokens ?? staticTokens('token-1')
  const fake = new FakeFetch()
  const clock = new ManualClock()
  const catalog = createSpotifyCatalog({
    config: enabledConfig(),
    tokens,
    fetch: fake.fetch,
    sleep: clock.sleep,
    onQuery: options.onQuery,
  })
  return { fake, clock, catalog, tokens }
}

const searchResult = (...items: unknown[]) => json(200, { tracks: { items } })

describe('parseSpotifyTrack', () => {
  it('maps a Spotify track with an honest, approximate year and attribution', () => {
    expect(parseSpotifyTrack(spotifyTrackJson())).toEqual({
      id: `spotify:${TRACK_ID}`,
      provider: 'spotify',
      providerTrackId: TRACK_ID,
      title: 'Bohemian Rhapsody - Remastered 2011',
      titleAliases: ['Bohemian Rhapsody'],
      artists: ['Queen'],
      artistAliases: [],
      originalYear: 1975,
      yearSource: 'provider_release_date',
      yearReliability: 'approximate',
      durationMs: 354_320,
      artworkUrl: 'https://i.scdn.co/image/large',
      tags: { genres: [], regions: [], themes: [] },
      version: 'remaster',
      attribution: { label: 'Spotify', url: `https://open.spotify.com/track/${TRACK_ID}` },
    })
  })

  it('handles year-only dates, missing dates, live versions and unknown versions', () => {
    expect(
      parseSpotifyTrack(
        spotifyTrackJson({ album: { release_date: '1975', release_date_precision: 'year' } }),
      ),
    ).toMatchObject({
      originalYear: 1975,
      artworkUrl: null,
    })
    expect(parseSpotifyTrack(spotifyTrackJson({ album: {} }))).toMatchObject({
      originalYear: null,
      yearSource: 'unknown',
      yearReliability: 'unsupported',
    })
    expect(
      parseSpotifyTrack(
        spotifyTrackJson({ name: 'Song (Live at Wembley)', album: { name: 'Live' } }),
      ),
    ).toMatchObject({
      version: 'live',
      titleAliases: ['Song'],
    })
    expect(
      parseSpotifyTrack(spotifyTrackJson({ name: 'Plain Song', album: { name: 'Album' } })),
    ).toMatchObject({
      version: 'unknown',
      titleAliases: [],
    })
  })

  it('rejects local files and malformed objects', () => {
    expect(parseSpotifyTrack(spotifyTrackJson({ is_local: true }))).toBeNull()
    expect(parseSpotifyTrack(spotifyTrackJson({ id: 'bad id' }))).toBeNull()
    expect(parseSpotifyTrack(spotifyTrackJson({ artists: [] }))).toBeNull()
    expect(parseSpotifyTrack(null)).toBeNull()
  })

  it('falls back to a canonical open.spotify.com link', () => {
    const t = parseSpotifyTrack(
      spotifyTrackJson({ external_urls: { spotify: 'https://evil.example/x' } }),
    )
    expect(t!.attribution!.url).toBe(`https://open.spotify.com/track/${TRACK_ID}`)
  })
})

describe('createSpotifyCatalog', () => {
  it('declares honest capabilities', () => {
    expect(setup().catalog.capabilities()).toEqual({
      search: true,
      suggestions: true,
      playlists: false,
      artwork: true,
      filters: {
        decade: 'approximate',
        genre: 'unsupported',
        region: 'unsupported',
        theme: 'unsupported',
      },
      originalReleaseYear: 'approximate',
      durations: true,
    })
  })

  it('supports every category except playlist import (approximate outside free play)', () => {
    const { catalog } = setup()
    const s = (ids: CategoryId[]) => catalog.categorySupport(ids)
    expect(s(['free'])).toEqual({ supported: true, reliability: 'reliable', estimatedTrackCount: null })
    for (const ids of [['1990s', '2000s'], ['estonian'], ['pop'], ['christmas'], ['estonian', '1990s']] as CategoryId[][]) {
      expect(s(ids), ids.join('+')).toEqual({ supported: true, reliability: 'approximate', estimatedTrackCount: null })
    }
    for (const ids of [['custom'], ['free', 'pop']] as CategoryId[][]) expect(s(ids).supported, ids.join('+')).toBe(false)
  })

  it('searches with limit ≤ 10, a bearer token and maps results', async () => {
    const { fake, catalog } = setup()
    fake.on('GET', SEARCH, () => searchResult(spotifyTrackJson(), { garbage: true }))
    const res = await catalog.search({ query: 'bohemian', excludeTrackIds: [], limit: 50 })
    expect(res.map((t) => t.id)).toEqual([`spotify:${TRACK_ID}`])
    const [call] = fake.calledWith('GET', SEARCH)
    expect(call!.url.searchParams.get('q')).toBe('bohemian')
    expect(call!.url.searchParams.get('type')).toBe('track')
    expect(call!.url.searchParams.get('limit')).toBe('10')
    expect(call!.headers.get('authorization')).toBe('Bearer token-1')
  })

  it('does not filter DJ search by decade (album dates are unreliable)', async () => {
    const { fake, catalog } = setup()
    fake.on('GET', SEARCH, () =>
      searchResult(
        spotifyTrackJson(),
        spotifyTrackJson({
          id: 'a'.repeat(22),
          name: 'Nineties',
          album: { release_date: '1994-01-01' },
        }),
      ),
    )
    const res = await catalog.search({
      query: 'x',
      categoryIds: ['1990s'],
      excludeTrackIds: [],
      limit: 5,
    })
    expect(fake.calls[0]!.url.searchParams.get('q')).toBe('x')
    // The 1975 song (album dated 1975 here, but often a later remaster) stays findable.
    expect(res.map((t) => t.title)).toEqual(['Bohemian Rhapsody - Remastered 2011', 'Nineties'])
  })

  it('strips field filters typed by the DJ and skips empty queries', async () => {
    const { fake, catalog } = setup()
    fake.on('GET', SEARCH, () => searchResult())
    await catalog.search({
      query: 'queen year:1975 artist:abba "x"',
      excludeTrackIds: [],
      limit: 5,
    })
    expect(fake.calls[0]!.url.searchParams.get('q')).toBe('queen x')
    expect(await catalog.search({ query: 'year:2000', excludeTrackIds: [], limit: 5 })).toEqual([])
    expect(fake.calls).toHaveLength(1)
  })

  it('suggests random decade tracks and excludes played ones', async () => {
    const { fake, catalog } = setup()
    const nineties = spotifyTrackJson({
      id: 'b'.repeat(22),
      name: 'B',
      album: { release_date: '1995' },
    })
    fake.on('GET', SEARCH, () =>
      searchResult(spotifyTrackJson({ album: { release_date: '1991' } }), nineties),
    )
    const res = await catalog.suggest({
      categoryIds: ['1990s'],
      excludeTrackIds: [`spotify:${TRACK_ID}`],
      limit: 5,
      rng: createSeededRng(1),
    })
    expect(res.map((t) => t.title)).toEqual(['B'])
    const q = fake.calls[0]!.url.searchParams.get('q')!
    expect(q).toMatch(/^[a-z] year:1990-1999$/)
    expect(Number(fake.calls[0]!.url.searchParams.get('offset'))).toBeLessThanOrEqual(100)
  })

  it('finds Estonian songs by Spotify genre tag and decade, trying genre spellings until one works', async () => {
    const queries: Array<{ q: string; results: number }> = []
    const { fake, catalog } = setup({ onQuery: (i) => queries.push(i) })
    fake.on('GET', SEARCH, (req) =>
      req.url.searchParams.get('q')!.startsWith('genre:estonian-pop')
        ? searchResult(spotifyTrackJson({ id: 'e'.repeat(22), name: 'Eesti lugu', album: { release_date: '1996-05-01' } }))
        : searchResult(),
    )
    let found: Track[] = []
    for (let seed = 1; seed <= 20 && found.length === 0; seed++) {
      found = await catalog.suggest({ categoryIds: ['estonian', '1990s'], excludeTrackIds: [], limit: 5, rng: createSeededRng(seed) })
    }
    expect(found.map((t) => t.title)).toEqual(['Eesti lugu'])
    expect(found[0]!.tags.regions).toEqual(['estonian'])
    const hit = queries.find((q) => q.results > 0)!
    expect(hit.q).toBe('genre:estonian-pop year:1990-1999')
    // Every query is a genre filter plus the decade.
    for (const q of queries) expect(q.q).toMatch(/^genre:estonian[a-z-]* year:1990-1999$/)
  })

  it('returns nothing (so callers fall back) when Spotify finds nothing, and never asks for playlists', async () => {
    const { fake, catalog } = setup()
    fake.on('GET', SEARCH, () => searchResult())
    expect(await catalog.suggest({ categoryIds: ['pop'], excludeTrackIds: [], limit: 5, rng: createSeededRng(1) })).toEqual([])
    expect(await catalog.suggest({ categoryIds: ['custom'], excludeTrackIds: [], limit: 5, rng: createSeededRng(1) })).toEqual([])
  })

  it('gets a track by id and returns null for foreign, invalid or missing ids', async () => {
    const { fake, catalog } = setup()
    fake.on('GET', `https://api.spotify.com/v1/tracks/${TRACK_ID}`, () =>
      json(200, spotifyTrackJson()),
    )
    expect((await catalog.getTrack(`spotify:${TRACK_ID}`))!.artists).toEqual(['Queen'])
    expect(await catalog.getTrack('builtin:queen-bohemian-rhapsody')).toBeNull()
    expect(await catalog.getTrack('spotify:../me')).toBeNull()
    expect(fake.calls).toHaveLength(1)
    fake.on('GET', `https://api.spotify.com/v1/tracks/${'c'.repeat(22)}`, () =>
      json(404, { error: { status: 404, message: 'Non existing id' } }),
    )
    expect(await catalog.getTrack(`spotify:${'c'.repeat(22)}`)).toBeNull()
  })

  it('refreshes the token once after a 401', async () => {
    const tokens = staticTokens('old', 'new')
    const { fake, catalog } = setup({ tokens })
    fake.on(
      'GET',
      SEARCH,
      () => json(401, { error: { status: 401, message: 'expired' } }),
      () => searchResult(spotifyTrackJson()),
    )
    expect(await catalog.search({ query: 'q', excludeTrackIds: [], limit: 1 })).toHaveLength(1)
    expect(tokens.invalidations).toBe(1)
    expect(fake.calls.map((c) => c.headers.get('authorization'))).toEqual([
      'Bearer old',
      'Bearer new',
    ])
  })

  it('honours a short Retry-After and fails fast on a long one', async () => {
    const { fake, clock, catalog } = setup()
    fake.on(
      'GET',
      SEARCH,
      () => json(429, {}, { 'Retry-After': '1' }),
      () => searchResult(),
    )
    await catalog.search({ query: 'q', excludeTrackIds: [], limit: 1 })
    expect(clock.sleeps).toEqual([1_000])

    fake.on('GET', SEARCH, () => json(429, {}, { 'Retry-After': '30' }))
    const err = await catalog
      .search({ query: 'q', excludeTrackIds: [], limit: 1 })
      .catch((e: unknown) => e)
    expect(err).toBeInstanceOf(SpotifyApiError)
    expect(err).toMatchObject({ status: 429, retryAfterMs: 30_000 })
    expect(clock.sleeps).toEqual([1_000])
  })

  it('reports availability from the token source', async () => {
    expect(await setup({ tokens: staticTokens(null) }).catalog.availability()).toEqual({
      available: false,
      reason: 'not_authorized',
    })
    expect(await setup().catalog.availability()).toEqual({ available: true })
  })
})
