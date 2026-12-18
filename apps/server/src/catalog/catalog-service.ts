import { randomUUID } from 'node:crypto'
import type { CategoryId, CatalogSource, CustomTrackInput, Track } from '@firstbeat/shared'
import { createSeededRng } from '@firstbeat/shared'
import { AppError } from '../errors'
import type { ProviderRegistry } from '../providers/provider-registry'
import { randomSeed } from '../security/tokens'

export const SUGGESTION_COUNT = 6
export const SEARCH_RESULT_LIMIT = 20
/** How long a DJ's selection may wait for the original release year. */
export const ORIGINAL_YEAR_BUDGET_MS = 6_000
/** Upper bound of search results remembered per (room, round, DJ). */
const MAX_CACHED_RESULTS = 200

interface SearchCache {
  roundNumber: number
  djId: string
  tracks: Map<string, Track>
}

/**
 * Catalog access for rooms: suggestions, DJ search and resolution of the DJ's selection.
 *
 * A DJ can only lock in a track id that the server itself offered to that DJ in the current
 * round (current suggestions or that DJ's own search results). Clients can never inject a
 * Track object.
 */
export class CatalogService {
  private readonly searchCache = new Map<string, SearchCache>()

  constructor(private readonly providers: ProviderRegistry) {}

  async suggest(params: {
    roomId: string
    source: CatalogSource
    categoryIds: CategoryId[]
    excludeTrackIds: string[]
    limit?: number
  }): Promise<Track[]> {
    const catalog = this.providers.catalogFor(params.roomId, params.source)
    const exclude = new Set(params.excludeTrackIds)
    const tracks = await catalog.suggest({
      categoryIds: params.categoryIds,
      excludeTrackIds: [...exclude],
      limit: params.limit ?? SUGGESTION_COUNT,
      rng: createSeededRng(randomSeed()),
    })
    return dedupe(tracks.filter((t) => !exclude.has(t.id)))
  }

  /**
   * Other songs by an artist (wrong options for multiple choice, D-024). Not added to any DJ's
   * selectable results.
   */
  async byArtist(params: { roomId: string; source: CatalogSource; artist: string; excludeTrackIds: string[]; limit?: number }): Promise<Track[]> {
    const artist = params.artist.trim()
    if (!artist) return []
    const catalog = this.providers.catalogFor(params.roomId, params.source)
    const exclude = new Set(params.excludeTrackIds)
    const wanted = artistKey(artist)
    const tracks = await catalog.search({ query: artist, categoryIds: [], excludeTrackIds: [...exclude], limit: params.limit ?? SEARCH_RESULT_LIMIT })
    return dedupe(tracks.filter((t) => !exclude.has(t.id) && t.artists.some((a) => artistKey(a) === wanted)))
  }

  /** Plain search for a player's own DJ queue (D-024): results are not selectable by the DJ. */
  async searchForQueue(params: { roomId: string; source: CatalogSource; query: string; categoryIds: CategoryId[]; excludeTrackIds: string[] }): Promise<Track[]> {
    const catalog = this.providers.catalogFor(params.roomId, params.source)
    const exclude = new Set(params.excludeTrackIds)
    const tracks = await catalog.search({
      query: params.query,
      categoryIds: params.categoryIds,
      excludeTrackIds: [...exclude],
      limit: SEARCH_RESULT_LIMIT,
    })
    return dedupe(tracks.filter((t) => !exclude.has(t.id))).slice(0, SEARCH_RESULT_LIMIT)
  }

  async search(params: {
    roomId: string
    roundNumber: number
    djId: string
    source: CatalogSource
    query: string
    categoryIds: CategoryId[]
    excludeTrackIds: string[]
  }): Promise<Track[]> {
    const catalog = this.providers.catalogFor(params.roomId, params.source)
    const exclude = new Set(params.excludeTrackIds)
    const tracks = dedupe(
      (
        await catalog.search({
          query: params.query,
          categoryIds: params.categoryIds,
          excludeTrackIds: [...exclude],
          limit: SEARCH_RESULT_LIMIT,
        })
      ).filter((t) => !exclude.has(t.id)),
    ).slice(0, SEARCH_RESULT_LIMIT)

    let cache = this.searchCache.get(params.roomId)
    if (!cache || cache.roundNumber !== params.roundNumber || cache.djId !== params.djId) {
      cache = { roundNumber: params.roundNumber, djId: params.djId, tracks: new Map() }
      this.searchCache.set(params.roomId, cache)
    }
    for (const t of tracks) {
      cache.tracks.delete(t.id)
      cache.tracks.set(t.id, t)
    }
    while (cache.tracks.size > MAX_CACHED_RESULTS) {
      const oldest = cache.tracks.keys().next().value
      if (oldest === undefined) break
      cache.tracks.delete(oldest)
    }
    return tracks
  }

  /**
   * Resolves a DJ's candidate id to a Track, only from the current suggestions or from search
   * results issued to this DJ in this round.
   */
  resolveCandidate(params: {
    roomId: string
    roundNumber: number
    djId: string
    candidateId: string
    suggestions: readonly Track[]
  }): Track | null {
    const fromSuggestions = params.suggestions.find((t) => t.id === params.candidateId)
    if (fromSuggestions) return fromSuggestions
    const cache = this.searchCache.get(params.roomId)
    if (!cache || cache.roundNumber !== params.roundNumber || cache.djId !== params.djId) return null
    return cache.tracks.get(params.candidateId) ?? null
  }

  /**
   * Spotify only knows the album date of a track (often a remaster or compilation). Before a
   * Spotify track is locked in, ask the public reference database (MusicBrainz) for the recording's
   * first release. Waits at most `budgetMs`; on any failure the provider year stays, marked
   * approximate as before.
   */
  async withOriginalYear(track: Track, budgetMs = ORIGINAL_YEAR_BUDGET_MS): Promise<Track> {
    const lookup = this.providers.originalYears
    if (!lookup || track.provider !== 'spotify' || track.yearSource === 'reference_database') return track
    const year = await Promise.race([
      lookup.originalYear(track.title, track.artists).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), budgetMs).unref?.()),
    ])
    if (year == null) return track
    return { ...track, originalYear: year, yearSource: 'reference_database', yearReliability: 'reliable' }
  }

  createCustomTrack(input: CustomTrackInput): Track {
    try {
      return this.providers.createCustomTrack(input, randomUUID)
    } catch {
      throw new AppError('INVALID_PAYLOAD', 'invalid custom track')
    }
  }

  forgetRoom(roomId: string): void {
    this.searchCache.delete(roomId)
    this.providers.forgetRoom?.(roomId)
  }
}

function dedupe(tracks: Track[]): Track[] {
  const seen = new Set<string>()
  const out: Track[] = []
  for (const t of tracks) {
    if (seen.has(t.id)) continue
    seen.add(t.id)
    out.push(t)
  }
  return out
}

function artistKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}
