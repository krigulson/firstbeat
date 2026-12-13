/**
 * Diacritic-insensitive catalog search with a simple, explainable ranking.
 */
import type { Track } from '@firstbeat/shared'
import { normalizeSearchText } from './text'

export { normalizeSearchText }

/** Pre-normalized search fields of one track. */
export interface SearchIndexEntry {
  track: Track
  titles: string[]
  artists: string[]
  /** All words of all fields (for token matching). */
  words: string[]
  haystack: string
}

export function buildSearchIndex(tracks: readonly Track[]): SearchIndexEntry[] {
  return tracks.map((track) => {
    const titles = [track.title, ...track.titleAliases].map(normalizeSearchText).filter(Boolean)
    const artists = [...track.artists, ...track.artistAliases]
      .map(normalizeSearchText)
      .filter(Boolean)
    const haystack = [...titles, ...artists].join(' ')
    return { track, titles, artists, words: haystack.split(' '), haystack }
  })
}

/**
 * Score of a track for a normalized query; 0 = no match. Higher is better:
 * exact title > title prefix > exact artist > title substring > artist prefix/substring >
 * every query token present (bonus for tokens that start a word).
 */
export function scoreEntry(entry: SearchIndexEntry, query: string): number {
  if (!query) return 0
  let best = 0
  for (const t of entry.titles) {
    if (t === query) best = Math.max(best, 1_000)
    else if (t.startsWith(query)) best = Math.max(best, 800)
    else if (t.includes(query)) best = Math.max(best, 600)
  }
  for (const a of entry.artists) {
    if (a === query) best = Math.max(best, 700)
    else if (a.startsWith(query)) best = Math.max(best, 550)
    else if (a.includes(query)) best = Math.max(best, 450)
  }
  if (best > 0) return best
  // Multi-word queries may mix title and artist words ("queen bohemian").
  const tokens = query.split(' ')
  let score = 200
  for (const token of tokens) {
    if (!entry.haystack.includes(token)) return 0
    if (entry.words.some((w) => w.startsWith(token))) score += 20
  }
  return score
}
