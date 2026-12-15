/**
 * Spotify CatalogProvider (gated). Uses only GET /v1/search and GET /v1/tracks/{id}.
 *
 * - Search `limit` is capped at 10 (Spotify reduced the maximum from 50 to 10 in February 2026).
 * - Only the decade filter is supported, via the `year:` search filter on the ALBUM release date,
 *   so it is `approximate`. Genre, region and theme filters are unsupported (no reliable data).
 * - Results carry artwork and a link back to open.spotify.com (Developer Policy attribution).
 * - The adapter persists nothing (Developer Terms §IV.3.1); callers must not persist results either.
 */
import { getCategory, validateCategoryCombination } from '@firstbeat/shared'
import type { CategoryId, Rng, Track } from '@firstbeat/shared'
import type {
  CatalogCapabilities,
  CatalogProvider,
  CategorySupport,
  ProviderAvailability,
  SearchRequest,
  SuggestRequest,
} from '@firstbeat/music-provider'
import { createSpotifyApiClient } from './api-client'
import type { SpotifyAccessTokenSource } from './auth'
import { assertSpotifyEnabled } from './config'
import type { SpotifyConfig } from './config'
import { SpotifyApiError } from './errors'
import { parseSpotifyTrack, spotifyTrackIdOf } from './mapping'
import { isRecord } from './util'

export const SPOTIFY_SEARCH_LIMIT_MAX = 10
/** Random offsets for suggestions stay small; deep result pages are mostly noise. */
export const SPOTIFY_SUGGEST_MAX_OFFSET = 100
const QUERY_MAX_LENGTH = 80

export const SPOTIFY_CATALOG_CAPABILITIES: Readonly<CatalogCapabilities> = Object.freeze({
  search: true,
  suggestions: true,
  playlists: false,
  artwork: true,
  filters: Object.freeze({
    decade: 'approximate',
    genre: 'unsupported',
    region: 'unsupported',
    theme: 'unsupported',
  }),
  originalReleaseYear: 'approximate',
  durations: true,
}) as Readonly<CatalogCapabilities>

export interface SpotifyCatalogDeps {
  config: SpotifyConfig
  /** Token source of the connected account (normally the room host's). */
  tokens: SpotifyAccessTokenSource
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  /** ISO 3166-1 alpha-2 market; omitted when undefined. Not 'from_token': refused for our scopes (403). */
  market?: string
  /** Reports each category query and how many tracks it found (diagnostics, no tokens). */
  onQuery?: (info: { q: string; results: number }) => void
}

/** Throws SpotifyGameplayDisabledError / SpotifyNotConfiguredError unless explicitly enabled. */
export function createSpotifyCatalog(deps: SpotifyCatalogDeps): CatalogProvider {
  assertSpotifyEnabled(deps.config)
  const api = createSpotifyApiClient({ tokens: deps.tokens, fetch: deps.fetch, sleep: deps.sleep })

  async function searchTracks(q: string, limit: number, offset = 0): Promise<Track[]> {
    const body = await api.request('GET', '/search', {
      query: {
        q,
        type: 'track',
        limit: Math.min(SPOTIFY_SEARCH_LIMIT_MAX, Math.max(1, limit)),
        offset,
        market: deps.market,
      },
    })
    const items =
      isRecord(body) && isRecord(body.tracks) && Array.isArray(body.tracks.items)
        ? body.tracks.items
        : []
    return items.flatMap((item) => {
      const t = parseSpotifyTrack(item)
      return t ? [t] : []
    })
  }

  function support(categoryIds: readonly CategoryId[]): CategorySupport {
    if (!validateCategoryCombination(categoryIds).ok) {
      return { supported: false, reliability: 'unsupported', estimatedTrackCount: null }
    }
    const kinds = new Set(categoryIds.map((id) => getCategory(id).kind))
    if (kinds.has('any'))
      return { supported: true, reliability: 'reliable', estimatedTrackCount: null }
    // 'custom' would need playlist import (not implemented).
    if (kinds.has('custom')) return { supported: false, reliability: 'unsupported', estimatedTrackCount: null }
    // Decades via `year:` (album date), genres/region/themes via Spotify's artist genre tags.
    return { supported: true, reliability: 'approximate', estimatedTrackCount: null }
  }

  return {
    source: 'spotify',
    displayName: 'Spotify',

    capabilities: () => ({
      ...SPOTIFY_CATALOG_CAPABILITIES,
      filters: { ...SPOTIFY_CATALOG_CAPABILITIES.filters },
    }),

    async availability(): Promise<ProviderAvailability> {
      try {
        const token = await deps.tokens.getAccessToken()
        return token ? { available: true } : { available: false, reason: 'not_authorized' }
      } catch {
        return {
          available: false,
          reason: 'error',
          detail: 'Could not obtain a Spotify access token.',
        }
      }
    },

    categorySupport: support,

    async suggest(request: SuggestRequest): Promise<Track[]> {
      if (request.limit <= 0 || !support(request.categoryIds).supported) return []
      const exclude = new Set(request.excludeTrackIds)
      // A few query variants (multi-word genre filters are unreliable on Spotify): first hit wins.
      for (const { q, maxOffset } of categoryQueries(request.categoryIds, request.rng)) {
        const offset = Math.floor(request.rng() * (maxOffset + 1))
        let tracks = await searchTracks(q, SPOTIFY_SEARCH_LIMIT_MAX, offset)
        if (tracks.length === 0 && offset > 0) tracks = await searchTracks(q, SPOTIFY_SEARCH_LIMIT_MAX, 0)
        const fresh = tracks
          .filter((t) => !exclude.has(t.id))
          .map((t) => tagWith(t, request.categoryIds))
        if (fresh.length > 0) {
          deps.onQuery?.({ q, results: fresh.length })
          return fresh.slice(0, request.limit)
        }
        deps.onQuery?.({ q, results: 0 })
      }
      return []
    },

    async search(request: SearchRequest): Promise<Track[]> {
      const text = sanitizeQuery(request.query)
      if (!text || request.limit <= 0) return []
      // No decade filter: Spotify only knows the ALBUM date, so a 1975 song on a 2011 remaster
      // would be hidden from a "1970s" room. The DJ picks; the original year is looked up later.
      const exclude = new Set(request.excludeTrackIds)
      const tracks = await searchTracks(text, request.limit)
      return tracks
        .filter((t) => !exclude.has(t.id))
        .slice(0, Math.min(request.limit, SPOTIFY_SEARCH_LIMIT_MAX))
    },

    async getTrack(trackId: string): Promise<Track | null> {
      const id = spotifyTrackIdOf(trackId)
      if (!id) return null
      try {
        const body = await api.request('GET', `/tracks/${id}`, { query: { market: deps.market } })
        return parseSpotifyTrack(body)
      } catch (err) {
        if (err instanceof SpotifyApiError && (err.status === 404 || err.status === 400))
          return null
        throw err
      }
    },
  }
}

function decadesOf(categoryIds: readonly CategoryId[]): number[] {
  return categoryIds.flatMap((id) => {
    const def = getCategory(id)
    return def.kind === 'decade' && def.decade != null ? [def.decade] : []
  })
}

/** Strips Spotify field-filter syntax from user input so a DJ cannot inject filters. */
function sanitizeQuery(query: string): string {
  return query
    .replace(/\b(artist|album|track|year|genre|isrc|upc|tag):\S*/gi, ' ')
    .replace(/["*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, QUERY_MAX_LENGTH)
}

function randomLetter(rng: Rng): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz'
  return letters[Math.min(letters.length - 1, Math.floor(rng() * letters.length))] ?? 'a'
}

/**
 * Spotify genre names per FIRSTBEAT category. Spotify tags ARTISTS with genres (e.g. "estonian pop");
 * the search filter only works reliably for one-word genres, and multi-word genres reportedly only
 * with dashes — so several variants are tried in random order.
 */
export const SPOTIFY_CATEGORY_GENRES: Partial<Record<CategoryId, readonly string[]>> = {
  estonian: ['estonian-pop', 'estonian-rock', 'estonian-hip-hop', 'estonian-indie', 'estonian'],
  pop: ['pop', 'dance-pop'],
  rock: ['rock', 'classic-rock', 'album-rock', 'hard-rock'],
  country: ['country', 'contemporary-country'],
  dance: ['dance-pop', 'edm', 'eurodance', 'house'],
  hiphop: ['hip-hop', 'rap'],
  eurovision: ['eurovision'],
  soundtracks: ['soundtrack', 'movie-tunes'],
}
/** Categories that are found by text, not by genre tag. */
const CATEGORY_TEXT: Partial<Record<CategoryId, string>> = { christmas: 'christmas' }
const MAX_QUERY_VARIANTS = 3

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** Search queries for a category combination (decades AND genre/region/theme), most specific first. */
export function categoryQueries(categoryIds: readonly CategoryId[], rng: Rng): Array<{ q: string; maxOffset: number }> {
  const decades = decadesOf(categoryIds)
  const decade = decades.length > 0 ? decades[Math.floor(rng() * decades.length)] : undefined
  const year = decade != null ? ` year:${decade}-${decade + 9}` : ''
  // Region beats genre when both are chosen (Estonian rock → estonian-rock first).
  const region = categoryIds.filter((id) => getCategory(id).kind === 'region')
  const others = categoryIds.filter((id) => getCategory(id).kind === 'genre' || getCategory(id).kind === 'theme')
  const tagged = [...region, ...others]
  // Estonian Christmas songs / Eurovision entries: Estonian words find them better than genre tags.
  if (region.includes('estonian')) {
    if (others.includes('christmas')) return ['jõulud', 'jõululaul', 'jõuluöö'].map((w) => ({ q: `${w}${year}`, maxOffset: 20 }))
    if (others.includes('eurovision')) return ['eesti laul', 'genre:eurovision estonia'].map((w) => ({ q: `${w}${year}`, maxOffset: 20 }))
  }
  const text = tagged.map((id) => CATEGORY_TEXT[id]).find((t) => t != null)
  if (text) return [{ q: `${text}${year}`, maxOffset: 40 }]
  const genres = tagged.flatMap((id) => shuffled(SPOTIFY_CATEGORY_GENRES[id] ?? [], rng)).slice(0, MAX_QUERY_VARIANTS)
  if (genres.length > 0) return genres.map((g) => ({ q: `genre:${g}${year}`, maxOffset: 40 }))
  // "Free choice" or decades only: popular tracks matching a random letter.
  return [{ q: `${randomLetter(rng)}${year}`, maxOffset: SPOTIFY_SUGGEST_MAX_OFFSET }]
}

/** Marks a Spotify track with the categories it was found for (the search did the filtering). */
function tagWith(track: Track, categoryIds: readonly CategoryId[]): Track {
  const regions = categoryIds.flatMap((id) => {
    const c = getCategory(id)
    return c.kind === 'region' && c.region ? [c.region] : []
  })
  const genres = categoryIds.flatMap((id) => {
    const c = getCategory(id)
    return c.kind === 'genre' && c.genre ? [c.genre] : []
  })
  const themes = categoryIds.flatMap((id) => {
    const c = getCategory(id)
    return c.kind === 'theme' && c.theme ? [c.theme] : []
  })
  return { ...track, tags: { genres, regions, themes } }
}

