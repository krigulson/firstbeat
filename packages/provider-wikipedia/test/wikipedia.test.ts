import { describe, expect, it } from 'vitest'
import { cleanTitle, createWikipediaFactLookup, shortExtract } from '../src/index'

type Pages = Record<string, { type?: string; title?: string; extract?: string } | number>

/** Fake fetch answering REST summary requests from a table keyed by "lang:Page_title". */
function fakeFetch(pages: Pages) {
  const calls: string[] = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const lang = url.hostname.split('.')[0]
    const page = decodeURIComponent(url.pathname.split('/').pop() ?? '')
    calls.push(`${lang}:${page}`)
    expect((init?.headers as Record<string, string>)['user-agent']).toBe('test-agent')
    const hit = pages[`${lang}:${page}`]
    if (hit === undefined) return new Response('{}', { status: 404 })
    if (typeof hit === 'number') return new Response('', { status: hit })
    return new Response(JSON.stringify({ content_urls: { desktop: { page: `https://${lang}.wikipedia.org/wiki/${page}` } }, ...hit }), { status: 200 })
  }) as typeof fetch
  return { impl, calls }
}

describe('Wikipedia facts', () => {
  it('prefers the song page (Estonian first) that names the artist', async () => {
    const f = fakeFetch({
      'et:Mere_lapsed': { title: 'Mere lapsed', extract: '„Mere lapsed“ on Koit Toome ja Laura Põldvere laul. See ilmus 1998. aastal.' },
    })
    const lookup = createWikipediaFactLookup({ userAgent: 'test-agent', fetch: f.impl })
    const fact = await lookup.factFor('Mere lapsed', ['Koit Toome'])
    expect(fact).toMatchObject({ about: 'song', lang: 'et', source: { label: 'Vikipeedia' } })
    expect(fact!.text).toContain('Koit Toome')
  })

  it('falls back to English and skips pages that are about something else', async () => {
    const f = fakeFetch({
      'en:Halo_(Beyoncé_song)': 404,
      'en:Halo_(song)': { type: 'disambiguation', extract: 'Halo may refer to several songs.' },
      'en:Halo': { title: 'Halo', extract: 'A halo is an optical phenomenon produced by light interacting with ice crystals.' },
      'en:Beyoncé': { title: 'Beyoncé', extract: 'Beyoncé Giselle Knowles-Carter is an American singer, songwriter and businesswoman. Dubbed "Queen Bey", she is a cultural icon.' },
    })
    const lookup = createWikipediaFactLookup({ userAgent: 'test-agent', fetch: f.impl })
    const fact = await lookup.factFor('Halo', ['Beyoncé'])
    expect(fact).toMatchObject({ about: 'artist', lang: 'en', source: { label: 'Wikipedia' } })
    expect(fact!.text).toMatch(/^Beyoncé Giselle Knowles-Carter is an American singer/)
  })

  it('a song page found via "(artist song)" wins; versions are stripped from the title', async () => {
    const f = fakeFetch({
      'en:Bohemian_Rhapsody_(Queen_song)': 404,
      'en:Bohemian_Rhapsody_(song)': 404,
      'en:Bohemian_Rhapsody': { title: 'Bohemian Rhapsody', extract: '"Bohemian Rhapsody" is a song by the British rock band Queen, released in 1975. It was written by Freddie Mercury.' },
    })
    const lookup = createWikipediaFactLookup({ userAgent: 'test-agent', fetch: f.impl })
    const fact = await lookup.factFor('Bohemian Rhapsody - Remastered 2011', ['Queen'])
    expect(fact).toMatchObject({ about: 'song', lang: 'en' })
    expect(f.calls).toContain('en:Bohemian_Rhapsody')
  })

  it('returns null when nothing trustworthy is found, and caches the answer', async () => {
    const f = fakeFetch({ 'en:Unknown_Band': { title: 'Unknown Band', extract: 'Unknown Band is a village in Somewhere.' } })
    const lookup = createWikipediaFactLookup({ userAgent: 'test-agent', fetch: f.impl })
    expect(await lookup.factFor('Some Song', ['Unknown Band'])).toBeNull()
    const n = f.calls.length
    expect(await lookup.factFor('Some Song', ['Unknown Band'])).toBeNull()
    expect(f.calls.length).toBe(n)
  })

  it('network errors yield null', async () => {
    const failing = (async () => {
      throw new Error('offline')
    }) as typeof fetch
    const lookup = createWikipediaFactLookup({ userAgent: 'test-agent', fetch: failing })
    expect(await lookup.factFor('Song', ['Artist'])).toBeNull()
  })

  it('keeps one or two sentences, at most ~300 characters', () => {
    expect(shortExtract('One. Two. Three.')).toBe('One. Two.')
    const long = `${'word '.repeat(80)}end.`
    expect(shortExtract(long).length).toBeLessThanOrEqual(300)
    expect(shortExtract(long).endsWith('…')).toBe(true)
    expect(cleanTitle('Song (feat. X)')).toBe('Song')
    expect(cleanTitle('Song - Live')).toBe('Song')
  })
})
