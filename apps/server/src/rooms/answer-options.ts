/**
 * Multiple-choice answer options (D-024): the right title / artist hidden among five plausible wrong
 * ones. Wrong titles come first from the same artist's other songs (hardest), then from songs of the
 * room's categories; wrong artists from the same pool. Every wrong option is checked with the answer
 * engine so that picking it can never count as right, and options that would be ambiguous with each
 * other are dropped. Fewer than three wrong options → no options for that criterion (players type).
 */
import { evaluateAnswer, normalizeText, type AnswerKey } from '@firstbeat/answer-engine'
import type { AnswerOptions, Track } from '@firstbeat/shared'

export const OPTION_COUNT = 6
const MIN_WRONG = 3

const VERSION_SUFFIX = /\s+-\s+.*$|\s*[([][^)\]]*(remaster|live|edit|version|mix|mono|stereo|feat|demo|acoustic|deluxe)[^)\]]*[)\]]\s*$/i

/** "Song - Remastered 2011" / "Song (Live)" → "Song": the right option must not stand out. */
export function displayTitle(title: string): string {
  return title.replace(VERSION_SUFFIX, '').trim() || title.trim()
}

function keyOf(track: Track): AnswerKey {
  return {
    title: track.title,
    titleAliases: track.titleAliases,
    artists: track.artists,
    artistAliases: track.artistAliases,
    year: track.originalYear,
  }
}

function verdict(key: AnswerKey, criterion: 'title' | 'artist', text: string): string {
  return evaluateAnswer({ [criterion]: text }, key, { criteria: [criterion], yearTolerance: 0 })[criterion]?.verdict ?? 'incorrect'
}

function norm(text: string): string {
  return normalizeText(text).replace(/\s+/g, '')
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j]!, out[i]!]
  }
  return out
}

/** Picks up to `count` wrong options: never right / close for the key, never near each other. */
function pickWrong(
  candidates: readonly string[],
  key: AnswerKey,
  criterion: 'title' | 'artist',
  right: string,
  count: number,
): string[] {
  const chosen: string[] = []
  const seen = new Set<string>([norm(right)])
  for (const raw of candidates) {
    if (chosen.length >= count) break
    const text = raw.trim()
    const n = norm(text)
    if (!text || !n || seen.has(n)) continue
    if (verdict(key, criterion, text) !== 'incorrect') continue
    // Two wrong options that would match each other confuse more than they test.
    const otherKey: AnswerKey = { title: text, titleAliases: [], artists: [text], artistAliases: [], year: null }
    if (chosen.some((c) => verdict(otherKey, criterion, c) !== 'incorrect')) continue
    seen.add(n)
    chosen.push(text)
  }
  return chosen
}

export function buildAnswerOptions(
  track: Track,
  pool: { sameArtist: readonly Track[]; similar: readonly Track[] },
  random: () => number = Math.random,
): AnswerOptions {
  const key = keyOf(track)
  const options: AnswerOptions = {}

  const rightTitle = verdict(key, 'title', displayTitle(track.title)) === 'correct' ? displayTitle(track.title) : track.title
  // Up to three of the same artist's other songs, the rest from the room's kind of music.
  const fromArtist = pickWrong(
    pool.sameArtist.filter((t) => t.id !== track.id).map((t) => displayTitle(t.title)),
    key,
    'title',
    rightTitle,
    3,
  )
  const titles = pickWrong(
    [...fromArtist, ...pool.similar.filter((t) => t.id !== track.id).map((t) => displayTitle(t.title))],
    key,
    'title',
    rightTitle,
    OPTION_COUNT - 1,
  )
  if (titles.length >= MIN_WRONG) options.title = shuffle([rightTitle, ...titles], random)

  const rightArtist = track.artists[0]?.trim()
  if (rightArtist) {
    const artists = pickWrong(
      pool.similar.filter((t) => t.id !== track.id).map((t) => t.artists[0] ?? ''),
      key,
      'artist',
      rightArtist,
      OPTION_COUNT - 1,
    )
    if (artists.length >= MIN_WRONG) options.artist = shuffle([rightArtist, ...artists], random)
  }
  return options
}
