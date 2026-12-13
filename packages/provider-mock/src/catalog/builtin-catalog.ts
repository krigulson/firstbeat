/**
 * CatalogProvider over the built-in curated catalog (or any injected track list).
 */
import {
  filterKindsUsed,
  matchesCategories,
  shuffle,
  validateCategoryCombination,
} from '@firstbeat/shared'
import type { CategoryId, MetadataReliability, Track } from '@firstbeat/shared'
import type {
  CatalogCapabilities,
  CatalogProvider,
  CategorySupport,
  ProviderAvailability,
  SearchRequest,
  SuggestRequest,
} from '@firstbeat/music-provider'
import { BUILTIN_TRACKS } from './builtin-tracks'
import { buildSearchIndex, normalizeSearchText, scoreEntry } from './search'

/** Upper bound for a single suggest/search response. */
export const MAX_RESULTS = 50

/**
 * Decade filtering is reliable: years are hand-curated original release years (a few Eurovision
 * entries carry a per-track `approximate` flag, see estonian.ts). Genre, region and theme tags are
 * editorial judgement calls, so those filters are declared `approximate`.
 */
export const BUILTIN_CATALOG_CAPABILITIES: Readonly<CatalogCapabilities> = Object.freeze({
  search: true,
  suggestions: true,
  playlists: false,
  artwork: false,
  filters: Object.freeze({
    decade: 'reliable',
    genre: 'approximate',
    region: 'approximate',
    theme: 'approximate',
  }),
  originalReleaseYear: 'reliable',
  durations: true,
}) as Readonly<CatalogCapabilities>

const RELIABILITY_RANK: Record<MetadataReliability, number> = {
  reliable: 0,
  approximate: 1,
  unsupported: 2,
}

export interface BuiltinCatalogOptions {
  /** Defaults to {@link BUILTIN_TRACKS}. Tracks are copied; later mutation of the input has no effect. */
  tracks?: readonly Track[]
}

export function createBuiltinCatalog(options: BuiltinCatalogOptions = {}): CatalogProvider {
  const tracks = (options.tracks ?? BUILTIN_TRACKS).map(cloneTrack)
  const byId = new Map(tracks.map((t) => [t.id, t]))
  const index = buildSearchIndex(tracks)

  function eligible(categoryIds: readonly CategoryId[], exclude: ReadonlySet<string>): Track[] {
    return tracks.filter((t) => !exclude.has(t.id) && matchesCategories(t, categoryIds))
  }

  function usable(categoryIds: readonly CategoryId[]): boolean {
    return validateCategoryCombination(categoryIds).ok && !categoryIds.includes('custom')
  }

  return {
    source: 'builtin',
    displayName: 'FIRSTBEAT catalog',

    capabilities: () => ({
      ...BUILTIN_CATALOG_CAPABILITIES,
      filters: { ...BUILTIN_CATALOG_CAPABILITIES.filters },
    }),

    availability: async (): Promise<ProviderAvailability> =>
      tracks.length > 0
        ? { available: true }
        : { available: false, reason: 'not_configured', detail: 'The built-in catalog is empty.' },

    categorySupport(categoryIds): CategorySupport {
      // "custom" means a provider playlist; the built-in catalog has none (manual-mode DJs enter
      // custom tracks by hand instead).
      if (!usable(categoryIds)) {
        return { supported: false, reliability: 'unsupported', estimatedTrackCount: null }
      }
      const count = eligible(categoryIds, new Set()).length
      const reliability = filterKindsUsed(categoryIds)
        .map((kind) => BUILTIN_CATALOG_CAPABILITIES.filters[kind])
        .reduce<MetadataReliability>(
          (worst, r) => (RELIABILITY_RANK[r] > RELIABILITY_RANK[worst] ? r : worst),
          'reliable',
        )
      return { supported: count > 0, reliability, estimatedTrackCount: count }
    },

    async suggest(request: SuggestRequest): Promise<Track[]> {
      const limit = clampLimit(request.limit)
      if (limit === 0 || !usable(request.categoryIds)) return []
      const pool = shuffle(
        request.rng,
        eligible(request.categoryIds, new Set(request.excludeTrackIds)),
      )
      // Prefer variety: at most one track per primary artist while the pool allows it.
      const picked: Track[] = []
      const artists = new Set<string>()
      const leftovers: Track[] = []
      for (const t of pool) {
        if (picked.length >= limit) break
        const artist = normalizeSearchText(t.artists[0] ?? '')
        if (artists.has(artist)) {
          leftovers.push(t)
          continue
        }
        artists.add(artist)
        picked.push(t)
      }
      for (const t of leftovers) {
        if (picked.length >= limit) break
        picked.push(t)
      }
      return picked.map(cloneTrack)
    },

    async search(request: SearchRequest): Promise<Track[]> {
      const limit = clampLimit(request.limit)
      const query = normalizeSearchText(request.query)
      if (limit === 0 || !query) return []
      const categoryIds = request.categoryIds
      const restrict = categoryIds != null && categoryIds.length > 0 && usable(categoryIds)
      const exclude = new Set(request.excludeTrackIds)
      return index
        .filter(
          (e) => !exclude.has(e.track.id) && (!restrict || matchesCategories(e.track, categoryIds)),
        )
        .map((e) => ({ track: e.track, score: scoreEntry(e, query) }))
        .filter((r) => r.score > 0)
        .sort(
          (a, b) =>
            b.score - a.score ||
            a.track.title.localeCompare(b.track.title, 'en') ||
            a.track.id.localeCompare(b.track.id, 'en'),
        )
        .slice(0, limit)
        .map((r) => cloneTrack(r.track))
    },

    async getTrack(trackId: string): Promise<Track | null> {
      const t = byId.get(trackId)
      return t ? cloneTrack(t) : null
    },
  }
}

function clampLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 0
  return Math.max(0, Math.min(MAX_RESULTS, Math.floor(limit)))
}

/** Deep copy so callers can never mutate the catalog. */
export function cloneTrack(t: Track): Track {
  return {
    ...t,
    titleAliases: [...t.titleAliases],
    artists: [...t.artists],
    artistAliases: [...t.artistAliases],
    tags: { genres: [...t.tags.genres], regions: [...t.tags.regions], themes: [...t.tags.themes] },
    attribution: t.attribution ? { ...t.attribution } : null,
  }
}
