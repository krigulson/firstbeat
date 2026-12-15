import { describe, expect, it } from 'vitest'
import { createMusicBrainzYearLookup, normalizeName, stripVersionInfo } from '../src'

const rec = (title: string, credit: string, date: string | null, score = 100, joined?: Array<[string, string]>) => ({
  title,
  score,
  'artist-credit': joined ? joined.map(([name, joinphrase]) => ({ name, joinphrase })) : [{ name: credit }],
  ...(date ? { 'first-release-date': date } : {}),
})

function setup(responses: Array<Response | Error>) {
  const calls: Array<{ url: URL; headers: Headers }> = []
  let time = 1_800_000_000_000
  const sleeps: number[] = []
  const lookup = createMusicBrainzYearLookup({
    userAgent: 'FIRSTBEAT/test',
    now: () => time,
    sleep: async (ms) => {
      sleeps.push(ms)
      time += ms
    },
    fetch: async (input, init) => {
      calls.push({ url: new URL(String(input)), headers: new Headers(init?.headers) })
      const next = responses.shift()
      if (!next) throw new Error('no response')
      if (next instanceof Error) throw next
      return next
    },
  })
  return { lookup, calls, sleeps }
}

/** `count` > returned recordings means "more pages exist" (then singles are searched too). */
const ok = (recordings: unknown[], count = 500) => new Response(JSON.stringify({ count, recordings }), { status: 200 })
const groups = (list: unknown[]) => new Response(JSON.stringify({ count: list.length, 'release-groups': list }), { status: 200 })

describe('MusicBrainz original year', () => {
  it('normalizes names and strips version suffixes', () => {
    expect(stripVersionInfo('Bohemian Rhapsody - Remastered 2011')).toBe('Bohemian Rhapsody')
    expect(normalizeName('Eesti muld ja Eesti süda (Live)')).toBe('eesti muld ja eesti suda')
  })

  it('takes the earliest first release of strictly matching recordings', async () => {
    const { lookup, calls } = setup([
      ok([
        rec('Bohemian Rhapsody', 'Queen', '1975-10-31'),
        rec('Bohemian Rhapsody (live)', 'Queen', '1979-06-22'),
        rec('Bohemian Rhapsody', 'Queen', '2011-03-14'),
        rec('Bohemian Rhapsody', 'Panic! at the Disco', '1970'), // cover: other artist
        rec('Bohemian Like You', 'Queen', '1960'), // other title
        rec('Bohemian Rhapsody', 'Queen', '1950', 20), // low score
      ]),
      groups([]),
    ])
    expect(await lookup.originalYear('Bohemian Rhapsody - Remastered 2011', ['Queen'])).toBe(1975)
    const q = calls[0]!.url.searchParams
    expect(calls[0]!.url.pathname).toBe('/ws/2/recording')
    expect(q.get('query')).toBe('recording:"Bohemian Rhapsody" AND artist:"Queen"')
    expect(q.get('fmt')).toBe('json')
    expect(q.get('limit')).toBe('100')
    expect(calls[0]!.headers.get('user-agent')).toBe('FIRSTBEAT/test')
    expect(calls[1]!.url.pathname).toBe('/ws/2/release-group')
    expect(calls[1]!.url.searchParams.get('query')).toBe(
      'releasegroup:"Bohemian Rhapsody" AND artist:"Queen" AND primarytype:single',
    )
  })

  it('also uses the song\'s single when the original recording is not among the results', async () => {
    const { lookup } = setup([
      ok([rec('Bohemian Rhapsody', 'Queen', '1985'), rec('Bohemian Rhapsody', 'Queen', '1992')]),
      groups([
        rec('Bohemian Rhapsody', 'Queen', '1975'),
        rec('Bohemian Rhapsody: The Original Soundtrack', 'Queen', '1970'), // not the exact title
      ]),
    ])
    expect(await lookup.originalYear('Bohemian Rhapsody', ['Queen'])).toBe(1975)
  })

  it('matches Estonian names without diacritics trouble and joined artist credits', async () => {
    const { lookup } = setup([
      ok([
        rec('Kaelakee hääl', '', '1996', 100, [['Maarja-Liis Ilus', ' & '], ['Ivo Linna', '']]),
        rec('Kaelakee haal', 'Ivo Linna', '1999'),
      ]),
      groups([]),
    ])
    expect(await lookup.originalYear('Kaelakee hääl', ['Ivo Linna'])).toBe(1996)
  })

  it('caches complete answers but not failures, retries once when busy, and spaces requests', async () => {
    const busy = () => new Response(JSON.stringify({ error: 'busy' }), { status: 503 })
    const { lookup, calls, sleeps } = setup([
      busy(), busy(), // recordings: 503 + one retry
      busy(), busy(), // singles: 503 + one retry
      ok([rec('Song', 'Band', '1984')]),
      groups([]),
    ])
    expect(await lookup.originalYear('Song', ['Band'])).toBeNull()
    expect(calls).toHaveLength(4)
    expect(sleeps).toContain(1_500)
    expect(await lookup.originalYear('Song', ['Band'])).toBe(1984) // the failure was not cached
    expect(await lookup.originalYear('Song', ['Band'])).toBe(1984) // the answer was cached
    expect(calls).toHaveLength(6)
    expect(sleeps.filter((ms) => ms === 1_100).length).toBeGreaterThan(0)
  })

  it('skips the singles search when every recording was already returned', async () => {
    const { lookup, calls } = setup([ok([rec('Mere lapsed', 'Koit Toome', '1998')], 1)])
    expect(await lookup.originalYear('Mere lapsed', ['Koit Toome'])).toBe(1998)
    expect(calls).toHaveLength(1)
  })

  it('uses a partial answer without caching it', async () => {
    const busy = () => new Response('{}', { status: 503 })
    const { lookup, calls } = setup([ok([rec('Song', 'Band', '1984')]), busy(), busy(), ok([]), groups([])])
    expect(await lookup.originalYear('Song', ['Band'])).toBe(1984)
    expect(await lookup.originalYear('Song', ['Band'])).toBeNull()
    expect(calls).toHaveLength(5)
  })

  it('returns null for unknown songs, network errors and unsafe input', async () => {
    const { lookup, calls } = setup([ok([]), groups([]), new Error('offline'), new Error('offline')])
    expect(await lookup.originalYear('Nothing Like This', ['Nobody'])).toBeNull()
    expect(await lookup.originalYear('Other', ['Someone'])).toBeNull()
    expect(await lookup.originalYear('"', ['\\'])).toBeNull()
    expect(calls).toHaveLength(4)
  })
})
