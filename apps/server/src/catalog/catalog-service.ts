import { randomUUID } from 'node:crypto'
import type { CategoryId, CatalogSource, CustomTrackInput, Track } from '@firstbeat/shared'
import { createSeededRng } from '@firstbeat/shared'
import { AppError } from '../errors'
import type { ProviderRegistry } from '../providers/provider-registry'
import { randomSeed } from '../security/tokens'

export const SUGGESTION_COUNT = 6
export const SEARCH_RESULT_LIMIT = 20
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
