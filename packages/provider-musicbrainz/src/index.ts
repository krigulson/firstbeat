/**
 * @firstbeat/provider-musicbrainz — original release years from MusicBrainz, the public music
 * metadata database (https://musicbrainz.org, core data CC0). Metadata only: no audio, no accounts.
 *
 * Why: Spotify only knows the release date of the album a track object belongs to, which is often a
 * remaster, a compilation or a later edition. A MusicBrainz recording carries `first-release-date`,
 * the earliest release that contains it. We search recordings by title + artist (up to 100: famous
 * songs have hundreds of live and compilation recordings) and singles with that exact title, keep only
 * strict matches and take the earliest year.
 *
 * API etiquette (https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting): at most one request per
 * second and an identifying User-Agent. A request carries only a song title and an artist name.
 * Every failure (503 "busy", timeout, network) yields `null`: callers keep their own year.
 */

export interface MusicBrainzYearLookup {
  /** Earliest release year of the recording, or null when unknown / MusicBrainz is unavailable. */
  originalYear(title: string, artists: readonly string[]): Promise<number | null>
}

export interface MusicBrainzOptions {
  /** e.g. "FIRSTBEAT/0.1 ( private hobby project )". */
  userAgent: string
  fetch?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Minimum spacing between requests (default 1100 ms; MusicBrainz allows 1 per second). */
  minIntervalMs?: number
  /** Per-request timeout (default 3000 ms). */
  timeoutMs?: number
  /** Retries after a 503 "busy" answer (default 1, after `retryDelayMs`). */
  retries?: number
  retryDelayMs?: number
  baseUrl?: string
  /** Latest plausible year (default: current year + 1). */
  maxYear?: number
}

export const MUSICBRAINZ_API_BASE_URL = 'https://musicbrainz.org/ws/2'
const SEARCH_LIMIT = 100
const MIN_SCORE = 60
const MAX_CACHE_ENTRIES = 2_000

const VERSION_WORDS =
  /\b(remaster(ed)?|live|edit|version|mono|stereo|mix|remix|demo|acoustic|single|deluxe|anniversary|radio)\b/i

/** "Song - Remastered 2011" / "Song (Live at X)" → "Song". */
export function stripVersionInfo(title: string): string {
  let out = title
  const dash = / - ([^-]+)$/.exec(out)
  if (dash && VERSION_WORDS.test(dash[1] ?? '')) out = out.slice(0, dash.index)
  const paren = /\s*[([]([^)\]]*)[)\]]\s*$/.exec(out)
  if (paren && VERSION_WORDS.test(paren[1] ?? '')) out = out.slice(0, paren.index)
  return out.trim() || title
}

/** Lower-case, accent-free, punctuation-free form used only for comparing names. */
export function normalizeName(value: string): string {
  return stripVersionInfo(value)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\s(feat|ft|featuring)\.?\s.*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function sameTitle(a: string, b: string): boolean {
  const x = normalizeName(a)
  const y = normalizeName(b)
  return x.length > 0 && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `))
}

function artistMatches(wanted: readonly string[], credit: string): boolean {
  const c = ` ${normalizeName(credit)} `
  return wanted.some((w) => {
    const n = normalizeName(w)
    return n.length > 0 && (c.includes(` ${n} `) || ` ${n} `.includes(c))
  })
}

/** Text inside a quoted Lucene phrase: quotes and backslashes would end or escape it. */
function phrase(value: string): string {
  return value.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A recording or a release group: both carry a title, an artist credit and a first-release date. */
interface Recording {
  title: string
  credit: string
  year: number | null
  score: number
}

function parseEntities(body: unknown, key: 'recordings' | 'release-groups', maxYear: number): Recording[] {
  const list = isRecord(body) ? body[key] : null
  if (!Array.isArray(list)) return []
  return list.flatMap((r) => {
    if (!isRecord(r) || typeof r.title !== 'string') return []
    const credits = Array.isArray(r['artist-credit']) ? r['artist-credit'] : []
    const credit = credits
      .map((c) => (isRecord(c) ? `${typeof c.name === 'string' ? c.name : ''}${typeof c.joinphrase === 'string' ? c.joinphrase : ''}` : ''))
      .join('')
    const date = typeof r['first-release-date'] === 'string' ? r['first-release-date'] : ''
    const m = /^(\d{4})/.exec(date)
    const year = m ? Number(m[1]) : null
    return [
      {
        title: r.title,
        credit,
        year: year != null && year >= 1900 && year <= maxYear ? year : null,
        score: typeof r.score === 'number' ? r.score : Number(r.score ?? 100),
      },
    ]
  })
}

/** Earliest year among recordings that strictly match the title and one of the artists. */
export function earliestMatchingYear(
  recordings: readonly Recording[],
  title: string,
  artists: readonly string[],
  exactTitle = false,
): number | null {
  let best: number | null = null
  for (const r of recordings) {
    if (r.year == null || r.score < MIN_SCORE) continue
    const titleOk = exactTitle ? normalizeName(title) === normalizeName(r.title) : sameTitle(title, r.title)
    if (!titleOk || !artistMatches(artists, r.credit)) continue
    if (best == null || r.year < best) best = r.year
  }
  return best
}

function sawEverything(body: unknown): boolean {
  if (!isRecord(body) || !Array.isArray(body.recordings)) return false
  return typeof body.count === 'number' && body.count <= body.recordings.length
}

export function createMusicBrainzYearLookup(options: MusicBrainzOptions): MusicBrainzYearLookup {
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init))
  const now = options.now ?? Date.now
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms))))
  const minIntervalMs = options.minIntervalMs ?? 1_100
  const timeoutMs = options.timeoutMs ?? 3_000
  const retries = options.retries ?? 1
  const retryDelayMs = options.retryDelayMs ?? 1_500
  const baseUrl = options.baseUrl ?? MUSICBRAINZ_API_BASE_URL
  const maxYear = options.maxYear ?? new Date(now()).getUTCFullYear() + 1
  const cache = new Map<string, number | null>()
  let nextSlot = 0
  let queue: Promise<unknown> = Promise.resolve()

  /** Serializes requests and keeps them at least `minIntervalMs` apart. */
  function throttled<T>(task: () => Promise<T>): Promise<T> {
    const run = async () => {
      const wait = nextSlot - now()
      if (wait > 0) await sleep(wait)
      nextSlot = now() + minIntervalMs
      return task()
    }
    const result = queue.then(run, run)
    queue = result.catch(() => undefined)
    return result
  }

  async function search(entity: 'recording' | 'release-group', query: string): Promise<unknown | 'unavailable'> {
    const url = new URL(`${baseUrl}/${entity}`)
    url.searchParams.set('query', query)
    url.searchParams.set('fmt', 'json')
    url.searchParams.set('limit', String(SEARCH_LIMIT))
    for (let attempt = 0; ; attempt++) {
      const res = await throttled(() =>
        doFetch(url.toString(), {
          headers: { Accept: 'application/json', 'User-Agent': options.userAgent },
          signal: AbortSignal.timeout(timeoutMs),
        }).catch(() => null),
      )
      if (res?.ok) return res.json().catch(() => 'unavailable' as const)
      if (res && (res.status === 503 || res.status === 429) && attempt < retries) {
        await sleep(retryDelayMs)
        continue
      }
      return 'unavailable'
    }
  }

  return {
    async originalYear(title, artists) {
      const cleanTitle = phrase(stripVersionInfo(title))
      const mainArtist = phrase(artists[0] ?? '')
      if (!cleanTitle || !mainArtist) return null
      const key = `${normalizeName(cleanTitle)}|${artists.map(normalizeName).join(',')}`
      if (cache.has(key)) return cache.get(key) ?? null
      const recordings = await search('recording', `recording:"${cleanTitle}" AND artist:"${mainArtist}"`)
      // When there are more recordings than one page (famous songs: hundreds of live and compilation
      // versions), also ask for the song's own single (exact title only, so an earlier album that
      // merely shares the name never counts). Otherwise every recording was seen already.
      const singles = sawEverything(recordings)
        ? { 'release-groups': [] }
        : await search('release-group', `releasegroup:"${cleanTitle}" AND artist:"${mainArtist}" AND primarytype:single`)
      const years = [
        recordings === 'unavailable'
          ? null
          : earliestMatchingYear(parseEntities(recordings, 'recordings', maxYear), cleanTitle, artists),
        singles === 'unavailable'
          ? null
          : earliestMatchingYear(parseEntities(singles, 'release-groups', maxYear), cleanTitle, artists, true),
      ].filter((y): y is number => y != null)
      const year = years.length > 0 ? Math.min(...years) : null
      // Only a complete answer is cached; after a failure the next selection asks again.
      if (recordings === 'unavailable' || singles === 'unavailable') return year
      if (cache.size >= MAX_CACHE_ENTRIES) {
        const oldest = cache.keys().next().value
        if (oldest !== undefined) cache.delete(oldest)
      }
      cache.set(key, year)
      return year
    },
  }
}
