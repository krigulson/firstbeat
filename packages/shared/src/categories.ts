/**
 * Music categories and filter semantics.
 *
 * Combination rule: categories of the SAME kind are OR-ed (1980s + 1990s = either decade),
 * categories of DIFFERENT kinds are AND-ed (Estonian + 1990s = Estonian AND from the 1990s).
 * "free" and "custom" are exclusive and cannot be combined with anything.
 *
 * Providers declare how reliably they can apply each filter kind (see MetadataReliability).
 * The UI must show uncertain support explicitly instead of pretending a filter is exact.
 */

export const CATEGORY_IDS = [
  'free',
  'estonian',
  '1970s',
  '1980s',
  '1990s',
  '2000s',
  '2010s',
  '2020s',
  'pop',
  'rock',
  'country',
  'dance',
  'hiphop',
  'eurovision',
  'christmas',
  'soundtracks',
  'custom',
] as const

export type CategoryId = (typeof CATEGORY_IDS)[number]

export type CategoryKind = 'any' | 'decade' | 'genre' | 'region' | 'theme' | 'custom'

/** Filter kinds that a provider may or may not support. */
export type FilterKind = 'decade' | 'genre' | 'region' | 'theme'

export type GenreId = 'pop' | 'rock' | 'country' | 'dance' | 'hiphop'
export type RegionId = 'estonian'
export type ThemeId = 'eurovision' | 'christmas' | 'soundtracks'

export interface CategoryDefinition {
  id: CategoryId
  kind: CategoryKind
  /** Decade start year for decade categories, e.g. 1990. */
  decade?: number
  genre?: GenreId
  region?: RegionId
  theme?: ThemeId
  /** Cannot be combined with other categories. */
  exclusive: boolean
  /** Icon name (resolved by the web app's icon set). */
  icon: string
  /** Two gradient stops for the category card (design-system colors). */
  gradient: readonly [string, string]
}

export const CATEGORIES: readonly CategoryDefinition[] = [
  { id: 'free', kind: 'any', exclusive: true, icon: 'shuffle', gradient: ['#7B5CFF', '#FF4FDB'] },
  { id: 'estonian', kind: 'region', region: 'estonian', exclusive: false, icon: 'flag', gradient: ['#0072CE', '#00E5FF'] },
  { id: '1970s', kind: 'decade', decade: 1970, exclusive: false, icon: 'vinyl', gradient: ['#FFB020', '#FF6B3D'] },
  { id: '1980s', kind: 'decade', decade: 1980, exclusive: false, icon: 'cassette', gradient: ['#FF4FDB', '#7B5CFF'] },
  { id: '1990s', kind: 'decade', decade: 1990, exclusive: false, icon: 'disc', gradient: ['#00E5FF', '#7B5CFF'] },
  { id: '2000s', kind: 'decade', decade: 2000, exclusive: false, icon: 'mp3', gradient: ['#9B5CFF', '#FF4FDB'] },
  { id: '2010s', kind: 'decade', decade: 2010, exclusive: false, icon: 'phone', gradient: ['#22C55E', '#00E5FF'] },
  { id: '2020s', kind: 'decade', decade: 2020, exclusive: false, icon: 'sparkles', gradient: ['#FF4FDB', '#FFB020'] },
  { id: 'pop', kind: 'genre', genre: 'pop', exclusive: false, icon: 'mic', gradient: ['#FF4FDB', '#FF8AE8'] },
  { id: 'rock', kind: 'genre', genre: 'rock', exclusive: false, icon: 'guitar', gradient: ['#FF3D5A', '#7B5CFF'] },
  { id: 'country', kind: 'genre', genre: 'country', exclusive: false, icon: 'hat', gradient: ['#FFB020', '#C2742F'] },
  { id: 'dance', kind: 'genre', genre: 'dance', exclusive: false, icon: 'bolt', gradient: ['#00E5FF', '#FF4FDB'] },
  { id: 'hiphop', kind: 'genre', genre: 'hiphop', exclusive: false, icon: 'headphones', gradient: ['#7B5CFF', '#22C55E'] },
  { id: 'eurovision', kind: 'theme', theme: 'eurovision', exclusive: false, icon: 'heart', gradient: ['#FF4FDB', '#00E5FF'] },
  { id: 'christmas', kind: 'theme', theme: 'christmas', exclusive: false, icon: 'snowflake', gradient: ['#22C55E', '#FF3D5A'] },
  { id: 'soundtracks', kind: 'theme', theme: 'soundtracks', exclusive: false, icon: 'film', gradient: ['#FFB020', '#7B5CFF'] },
  { id: 'custom', kind: 'custom', exclusive: true, icon: 'list', gradient: ['#4B4470', '#7B5CFF'] },
] as const

const BY_ID = new Map<CategoryId, CategoryDefinition>(CATEGORIES.map((c) => [c.id, c]))

export function getCategory(id: CategoryId): CategoryDefinition {
  const def = BY_ID.get(id)
  if (!def) throw new Error(`Unknown category: ${id}`)
  return def
}

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && BY_ID.has(value as CategoryId)
}

export const MAX_COMBINED_CATEGORIES = 4

export type CategoryCombinationError =
  | 'EMPTY'
  | 'TOO_MANY'
  | 'DUPLICATE'
  | 'EXCLUSIVE_COMBINED'
  | 'UNKNOWN_CATEGORY'

export function validateCategoryCombination(
  ids: readonly string[],
): { ok: true } | { ok: false; error: CategoryCombinationError } {
  if (ids.length === 0) return { ok: false, error: 'EMPTY' }
  if (ids.length > MAX_COMBINED_CATEGORIES) return { ok: false, error: 'TOO_MANY' }
  if (new Set(ids).size !== ids.length) return { ok: false, error: 'DUPLICATE' }
  for (const id of ids) if (!isCategoryId(id)) return { ok: false, error: 'UNKNOWN_CATEGORY' }
  const defs = (ids as CategoryId[]).map(getCategory)
  if (defs.length > 1 && defs.some((d) => d.exclusive)) return { ok: false, error: 'EXCLUSIVE_COMBINED' }
  return { ok: true }
}

/** Minimal track facts needed to test category membership. */
export interface CategorizableTrack {
  originalYear: number | null
  tags: { genres: readonly GenreId[]; regions: readonly RegionId[]; themes: readonly ThemeId[] }
}

/**
 * True when the track satisfies the combination (OR within kind, AND across kinds).
 * A track with unknown year never matches a decade filter.
 * "custom" is resolved by the provider (playlist membership), so it always returns true here.
 */
export function matchesCategories(track: CategorizableTrack, ids: readonly CategoryId[]): boolean {
  const defs = ids.map(getCategory)
  if (defs.some((d) => d.kind === 'any' || d.kind === 'custom')) return true
  const byKind = new Map<CategoryKind, CategoryDefinition[]>()
  for (const d of defs) byKind.set(d.kind, [...(byKind.get(d.kind) ?? []), d])
  for (const [kind, group] of byKind) {
    const anyMatch = group.some((d) => {
      switch (kind) {
        case 'decade':
          return (
            track.originalYear != null &&
            d.decade != null &&
            track.originalYear >= d.decade &&
            track.originalYear < d.decade + 10
          )
        case 'genre':
          return d.genre != null && track.tags.genres.includes(d.genre)
        case 'region':
          return d.region != null && track.tags.regions.includes(d.region)
        case 'theme':
          return d.theme != null && track.tags.themes.includes(d.theme)
        default:
          return true
      }
    })
    if (!anyMatch) return false
  }
  return true
}

/** Filter kinds that a combination actually uses (for capability checks). */
export function filterKindsUsed(ids: readonly CategoryId[]): FilterKind[] {
  const kinds = new Set<FilterKind>()
  for (const id of ids) {
    const k = getCategory(id).kind
    if (k === 'decade' || k === 'genre' || k === 'region' || k === 'theme') kinds.add(k)
  }
  return [...kinds]
}
