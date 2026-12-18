/**
 * @firstbeat/provider-wikipedia — a short fact about the song (or, failing that, its artist) from
 * the Wikipedia page summary, shown at the reveal (D-024). Text only; no accounts, no audio.
 *
 * Lookup: the REST summary endpoint (`/api/rest_v1/page/summary/{title}`, follows redirects) is
 * tried for a few likely page titles — Estonian Wikipedia first, then English:
 *   song:   "{Title} ({Artist} song)", "{Title} (song)", "{Title}"   (et: "{Title} (laul)", "{Title}")
 *   artist: "{Artist} (band)", "{Artist} (singer)", "{Artist}"        (et: "{Artist}")
 * A page counts only if it is not a disambiguation page and its summary names the artist (song pages)
 * or reads like a musician's page (artist pages) — a wrong page is worse than none. The first one
 * or two sentences are kept (max ~300 characters). Requests carry only a song title and an artist
 * name; every failure yields `null`.
 */

export interface TrackFact {
  /** One or two sentences, as written on Wikipedia (Estonian or English). */
  text: string
  /** 'song' when the page is about the song itself, 'artist' when about the performer. */
  about: 'song' | 'artist'
  lang: 'et' | 'en'
  source: { label: string; url: string }
}

export interface WikipediaFactLookup {
  factFor(title: string, artists: readonly string[]): Promise<TrackFact | null>
}

export interface WikipediaOptions {
  /** e.g. "FIRSTBEAT/0.1 (private hobby project)" — Wikimedia asks for an identifying agent. */
  userAgent: string
  fetch?: typeof fetch
  /** Per-request timeout (default 3000 ms). */
  timeoutMs?: number
  /** Languages in order of preference (default et, en). */
  langs?: ReadonlyArray<'et' | 'en'>
}

const MAX_CHARS = 300
const MAX_CACHE_ENTRIES = 1_000
const MUSICIAN_WORDS =
  /\b(band|singer|musician|rapper|duo|group|songwriter|composer|dj|producer|ansambel|bänd|laulja|muusik|helilooja|räppar|duo|grupp|ansambli)\b/i

/** Lower-case, accent-free, punctuation-free form for comparing names. */
export function normalizeName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function withoutName(text: string, name: string): string {
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return escaped ? text.replace(new RegExp(escaped, 'gi'), ' ') : text
}

/** "Song - Remastered 2011" / "Song (Live)" / "Song (feat. X)" → "Song". */
export function cleanTitle(title: string): string {
  return (
    title
      .replace(/\s+-\s+.*$/, '')
      .replace(/\s*[([][^)\]]*[)\]]\s*$/, '')
      .trim() || title.trim()
  )
}

/** First one or two sentences, at most MAX_CHARS (cut at a word with an ellipsis). */
export function shortExtract(extract: string): string {
  const text = extract.replace(/\s+/g, ' ').trim()
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [text]
  let out = sentences[0]?.trim() ?? text
  const second = sentences[1]?.trim()
  if (second && out.length + 1 + second.length <= MAX_CHARS) out = `${out} ${second}`
  if (out.length > MAX_CHARS) out = `${out.slice(0, MAX_CHARS - 1).replace(/\s+\S*$/, '')}…`
  return out
}

interface Summary {
  type?: string
  title?: string
  extract?: string
  content_urls?: { desktop?: { page?: string } }
}

export function createWikipediaFactLookup(options: WikipediaOptions): WikipediaFactLookup {
  const doFetch = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? 3_000
  const langs = options.langs ?? (['et', 'en'] as const)
  const cache = new Map<string, Promise<TrackFact | null>>()

  async function summary(lang: 'et' | 'en', page: string): Promise<Summary | null> {
    const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(page.replace(/ /g, '_'))}`
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await doFetch(url, {
        headers: { 'user-agent': options.userAgent, accept: 'application/json' },
        signal: controller.signal,
        redirect: 'follow',
      })
      if (!res.ok) return null
      const body = (await res.json()) as unknown
      return body && typeof body === 'object' ? (body as Summary) : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  function toFact(s: Summary, lang: 'et' | 'en', about: TrackFact['about']): TrackFact | null {
    if (!s.extract || s.type === 'disambiguation') return null
    const text = shortExtract(s.extract)
    if (text.length < 20) return null
    return {
      text,
      about,
      lang,
      source: {
        label: lang === 'et' ? 'Vikipeedia' : 'Wikipedia',
        url: s.content_urls?.desktop?.page ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent((s.title ?? '').replace(/ /g, '_'))}`,
      },
    }
  }

  async function songFact(title: string, artist: string): Promise<TrackFact | null> {
    const artistKey = normalizeName(artist)
    for (const lang of langs) {
      const pages = lang === 'et' ? [`${title} (laul)`, title] : [`${title} (${artist} song)`, `${title} (song)`, title]
      for (const page of pages) {
        const s = await summary(lang, page)
        // A song page must name the artist (else it is another song, a film, a place …).
        if (s?.extract && artistKey && normalizeName(s.extract).includes(artistKey)) {
          const fact = toFact(s, lang, 'song')
          if (fact) return fact
        }
      }
    }
    return null
  }

  async function artistFact(artist: string): Promise<TrackFact | null> {
    const artistKey = normalizeName(artist)
    for (const lang of langs) {
      const pages = lang === 'et' ? [artist] : [`${artist} (band)`, `${artist} (singer)`, artist]
      for (const page of pages) {
        const s = await summary(lang, page)
        // The artist's own name ("… Band") does not prove the page is about musicians.
        if (!s?.extract || !MUSICIAN_WORDS.test(withoutName(s.extract, artist))) continue
        if (s.title && !normalizeName(s.title).startsWith(artistKey)) continue
        const fact = toFact(s, lang, 'artist')
        if (fact) return fact
      }
    }
    return null
  }

  return {
    factFor(rawTitle, artists) {
      const title = cleanTitle(rawTitle)
      const artist = artists[0]?.trim() ?? ''
      if (!title || !artist) return Promise.resolve(null)
      const key = `${normalizeName(title)}|${normalizeName(artist)}`
      const cached = cache.get(key)
      if (cached) return cached
      const result = (async () => (await songFact(title, artist)) ?? (await artistFact(artist)))().catch(() => null)
      if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!)
      cache.set(key, result)
      return result
    },
  }
}
