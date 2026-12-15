/**
 * Finds the Spotify recording of a non-Spotify track (a built-in catalog entry or a DJ's custom
 * song) so Spotify Connect can play it. Runs on the server only; the result never reaches players.
 *
 * Matching is deliberately strict: playing a different song than the one players have to name would
 * break the round. The title (without version suffixes such as "- Remastered 2011") must match, and
 * at least one artist must match. No match → the caller reports `unsupported_track`.
 */
import type { ClipWindow, Track } from '@firstbeat/shared'
import { createSpotifyApiClient } from './api-client'
import type { SpotifyApiClient } from './api-client'
import type { SpotifyAccessTokenSource } from './auth'
import { assertSpotifyEnabled } from './config'
import type { SpotifyConfig } from './config'
import { parseSpotifyTrack, stripVersionInfo } from './mapping'
import { isRecord } from './util'

export interface ResolvedSpotifyTrack {
  /** Base-62 Spotify track id. */
  id: string
  durationMs: number | null
}

const RESOLVE_SEARCH_LIMIT = 10
/** Keep this much of the recording after the clip so a clip never runs into the track's end. */
export const CLIP_END_MARGIN_MS = 3_000

/** Lower-case, accent-free, punctuation-free form used only for comparing names. */
export function simplifyForMatch(value: string): string {
  return stripVersionInfo(value)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\s(feat|ft|featuring)\.?\s.*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function titlesMatch(wanted: readonly string[], candidate: string): boolean {
  const c = simplifyForMatch(candidate)
  if (!c) return false
  return wanted.some((w) => {
    const t = simplifyForMatch(w)
    return t.length > 0 && (t === c || c.startsWith(`${t} `) || t.startsWith(`${c} `))
  })
}

function artistsMatch(wanted: readonly string[], candidate: readonly string[]): boolean {
  const want = wanted.map(simplifyForMatch).filter(Boolean)
  const joined = ` ${want.join(' ')} `
  return candidate.some((name) => {
    const c = simplifyForMatch(name)
    return c.length > 0 && (want.includes(c) || joined.includes(` ${c} `))
  })
}

/** Removes Spotify field-filter syntax and quotes from free text. */
function queryText(value: string): string {
  return value
    .replace(/\b(artist|album|track|year|genre|isrc|upc|tag):/gi, ' ')
    .replace(/["*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
}

/** Picks the best strict match: originals and remasters before live versions and remixes. */
export function pickSpotifyMatch(track: Track, candidates: readonly Track[]): Track | null {
  const titles = [track.title, ...track.titleAliases]
  const artists = [...track.artists, ...track.artistAliases]
  const matches = candidates.filter((c) => titlesMatch(titles, c.title) && artistsMatch(artists, c.artists))
  return matches.find((c) => c.version !== 'live' && c.version !== 'remix') ?? matches[0] ?? null
}

export async function resolveSpotifyTrack(
  api: SpotifyApiClient,
  track: Track,
): Promise<ResolvedSpotifyTrack | null> {
  const title = queryText(track.title)
  const artist = queryText(track.artists[0] ?? '')
  if (!title) return null
  const queries = artist ? [`${title} ${artist}`, `track:${title} artist:${artist}`] : [title]
  for (const q of queries) {
    // No `market`: with a user token Spotify already uses the account's country, and
    // `market=from_token` is refused with 403 "Insufficient client scope" for our minimal scopes.
    const body = await api.request('GET', '/search', {
      query: { q, type: 'track', limit: RESOLVE_SEARCH_LIMIT },
    })
    const items =
      isRecord(body) && isRecord(body.tracks) && Array.isArray(body.tracks.items) ? body.tracks.items : []
    const candidates = items.flatMap((item) => {
      const parsed = parseSpotifyTrack(item)
      return parsed ? [parsed] : []
    })
    const match = pickSpotifyMatch(track, candidates)
    if (match?.providerTrackId) return { id: match.providerTrackId, durationMs: match.durationMs }
  }
  return null
}

/**
 * The engine picks the clip from catalog data, which can disagree with the actual recording
 * (built-in durations are partly estimates). Move the clip earlier if it would run past the end.
 */
export function fitClipStartMs(clip: Pick<ClipWindow, 'startMs' | 'durationMs'>, durationMs: number | null): number {
  if (durationMs == null) return clip.startMs
  const latest = durationMs - clip.durationMs - CLIP_END_MARGIN_MS
  if (latest <= 0) return 0
  return Math.min(clip.startMs, latest)
}

/** Shared "non-Spotify track id → Spotify recording (null = not on Spotify)" memo. */
export type SpotifyResolveCache = Map<string, ResolvedSpotifyTrack | null>

/**
 * Whether a built-in/custom track can be played on Spotify (Auto DJ checks before picking, so a round
 * never stalls on a song Spotify does not have). Uses the same cache as playback.
 */
export function createSpotifyPlayabilityCheck(deps: {
  config: SpotifyConfig
  tokensForRoom: (roomId: string) => SpotifyAccessTokenSource | null
  cache: SpotifyResolveCache
  fetch?: typeof fetch
}): (roomId: string, track: Track) => Promise<boolean> {
  assertSpotifyEnabled(deps.config)
  return async (roomId, track) => {
    if (track.provider === 'spotify') return true
    const known = deps.cache.get(track.id)
    if (known !== undefined) return known !== null
    const tokens = deps.tokensForRoom(roomId)
    if (!tokens) return false
    const match = await resolveSpotifyTrack(createSpotifyApiClient({ tokens, fetch: deps.fetch }), track)
    deps.cache.set(track.id, match)
    return match !== null
  }
}

