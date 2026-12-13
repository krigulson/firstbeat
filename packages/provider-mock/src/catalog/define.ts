/**
 * Typed helpers for authoring the built-in catalog.
 *
 * Every entry is a REAL recording described only by facts (title, artists, original release year,
 * approximate duration, curated tags). No audio, artwork or third-party content is stored.
 */
import type { GenreId, MetadataReliability, RegionId, ThemeId, Track } from '@firstbeat/shared'
import { foldToAscii, normalizeSearchText } from './text'

export type CatalogTag = GenreId | RegionId | ThemeId

const GENRES: readonly GenreId[] = ['pop', 'rock', 'country', 'dance', 'hiphop']
const REGIONS: readonly RegionId[] = ['estonian']
const THEMES: readonly ThemeId[] = ['eurovision', 'christmas', 'soundtracks']

export interface SongOptions {
  titleAliases?: readonly string[]
  artistAliases?: readonly string[]
  /**
   * Defaults to 'reliable'. Use 'approximate' when the stored year follows a documented convention
   * that may differ from the strict first-publication year (e.g. Eurovision contest year).
   */
  yearReliability?: Extract<MetadataReliability, 'reliable' | 'approximate'>
  /** Override the derived slug (only needed to resolve a collision). */
  slug?: string
}

/** "m:ss" duration literal, e.g. '3:51'. */
export type DurationLiteral = `${number}:${number}`

/** Builds a built-in catalog Track. Id: `builtin:<slug of primary artist + title>`. */
export function song(
  title: string,
  artists: string | readonly string[],
  year: number,
  duration: DurationLiteral,
  tags: readonly CatalogTag[],
  options: SongOptions = {},
): Track {
  const artistList = typeof artists === 'string' ? [artists] : [...artists]
  const slug = options.slug ?? slugify(`${artistList[0] ?? ''} ${title}`)
  return {
    id: `builtin:${slug}`,
    provider: 'builtin',
    providerTrackId: slug,
    title,
    titleAliases: distinctAliases(options.titleAliases ?? [], [title]),
    artists: artistList,
    artistAliases: distinctAliases(options.artistAliases ?? [], artistList),
    originalYear: year,
    yearSource: 'curated',
    yearReliability: options.yearReliability ?? 'reliable',
    durationMs: parseDuration(duration),
    artworkUrl: null,
    tags: {
      genres: GENRES.filter((g) => tags.includes(g)),
      regions: REGIONS.filter((r) => tags.includes(r)),
      themes: THEMES.filter((t) => tags.includes(t)),
    },
    version: 'original',
    attribution: null,
  }
}

/**
 * Drops aliases that add nothing after normalization (punctuation, diacritics, '&' vs 'and' — both
 * catalog search and the answer engine already fold those), keeping the first spelling of each.
 */
function distinctAliases(aliases: readonly string[], canonical: readonly string[]): string[] {
  const seen = new Set(canonical.map(normalizeSearchText))
  const out: string[] = []
  for (const alias of aliases) {
    const key = normalizeSearchText(alias)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(alias)
  }
  return out
}

/** '3:51' → 231000. Throws on malformed input (caught by the catalog tests at build time). */
export function parseDuration(value: string): number {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value)
  if (!match) throw new Error(`Invalid duration literal: ${value}`)
  return (Number(match[1]) * 60 + Number(match[2])) * 1_000
}

/** ASCII slug: diacritics removed, lower case, non-alphanumerics collapsed to '-'. */
export function slugify(value: string): string {
  return foldToAscii(value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
