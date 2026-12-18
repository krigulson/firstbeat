/**
 * String similarity primitives and the conservative, length-aware verdict thresholds.
 */
import type { MatchVerdict } from './index'

/**
 * Thresholds (documented in README.md "Fuzzy matching"). All lengths/distances are measured in code
 * points on the *compact* form (normalized text with spaces removed), so spacing never counts as an
 * edit ("PohjaTallinn" = "Põhja-Tallinn", "Jay Z" = "Jay-Z").
 */
export const MATCH_THRESHOLDS = {
  /** If either compact string is this short or shorter, only an exact match can be 'correct'. */
  shortMaxLength: 3,
  /**
   * Typos forgiven as 'correct', by the longer compact length (D-024, friendlier for a party game):
   * 1 edit from 5 characters ("Quen" → Queen), 2 from 10, 3 from 16. Never more than 3.
   */
  correctEdits: [
    { minLength: 16, edits: 3 },
    { minLength: 10, edits: 2 },
    { minLength: 5, edits: 1 },
  ],
  /** similarity ≥ this → 'close' (ambiguous: the DJ or the other players decide). */
  closeMinSimilarity: 0.7,
} as const

/** How many edits still count as 'correct' for strings of this (longer, compact) length. */
export function allowedEdits(maxLength: number): number {
  for (const step of MATCH_THRESHOLDS.correctEdits) if (maxLength >= step.minLength) return step.edits
  return 0
}

/**
 * Optimal String Alignment distance (restricted Damerau-Levenshtein): insertions, deletions,
 * substitutions and transpositions of adjacent characters each cost 1. Works on code points.
 */
export function osaDistance(a: string, b: string): number {
  const s = Array.from(a)
  const t = Array.from(b)
  const n = s.length
  const m = t.length
  if (n === 0) return m
  if (m === 0) return n
  let prevPrev = new Int32Array(m + 1)
  let prev = new Int32Array(m + 1)
  let curr = new Int32Array(m + 1)
  for (let j = 0; j <= m; j++) prev[j] = j
  for (let i = 1; i <= n; i++) {
    curr[0] = i
    const si = s[i - 1]
    for (let j = 1; j <= m; j++) {
      const tj = t[j - 1]
      const cost = si === tj ? 0 : 1
      let value = Math.min(at(prev, j) + 1, at(curr, j - 1) + 1, at(prev, j - 1) + cost)
      if (i > 1 && j > 1 && si === t[j - 2] && s[i - 2] === tj) {
        value = Math.min(value, at(prevPrev, j - 2) + 1)
      }
      curr[j] = value
    }
    const recycled = prevPrev
    prevPrev = prev
    prev = curr
    curr = recycled
  }
  return at(prev, m)
}

function at(row: Int32Array, index: number): number {
  return row[index] ?? 0
}

export function codePointLength(text: string): number {
  let length = 0
  for (const _ of text) length++
  return length
}

/** 1 − distance / max(length). Two empty strings are identical (1). */
export function similarity(a: string, b: string): number {
  const maxLength = Math.max(codePointLength(a), codePointLength(b))
  if (maxLength === 0) return 1
  return 1 - osaDistance(a, b) / maxLength
}

/** Pre-computed comparison forms of one normalized string. */
export interface TextForms {
  /** Normalized text (tokens joined by single spaces). */
  text: string
  tokens: readonly string[]
  /** Text without spaces. */
  compact: string
  /** Tokens sorted alphabetically, joined without spaces (word-order-insensitive form). */
  sortedCompact: string
  /** Digit runs, sorted — numbers must agree for a 'correct' verdict. */
  numbers: readonly string[]
}

export function formsFromTokens(tokens: readonly string[]): TextForms {
  const compact = tokens.join('')
  return {
    text: tokens.join(' '),
    tokens,
    compact,
    sortedCompact: [...tokens].sort().join(''),
    numbers: (compact.match(/\d+/g) ?? []).sort(),
  }
}

export interface Comparison {
  verdict: MatchVerdict
  similarity: number
}

const VERDICT_RANK: Readonly<Record<MatchVerdict, number>> = { correct: 2, close: 1, incorrect: 0 }

/** True if `a` is a better comparison than `b` (verdict first, then similarity). */
export function isBetter(a: Comparison, b: Comparison): boolean {
  const byVerdict = VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict]
  if (byVerdict !== 0) return byVerdict > 0
  return a.similarity > b.similarity
}

/**
 * Compares a normalized input with one accepted variant:
 *  - identical compact forms (spacing-insensitive) or identical sorted-token forms → 'correct' (1.0)
 *  - either side purely numeric ("1999") → 'incorrect' unless identical
 *  - either side ≤ `shortMaxLength` characters → never 'correct' unless identical
 *  - at most `allowedEdits(longer length)` edits and the same numbers → 'correct'
 *  - similarity ≥ `closeMinSimilarity` → 'close'
 *  - otherwise 'incorrect'
 * Similarity is the better of the direct and the word-order-insensitive comparison.
 */
export function compareForms(input: TextForms, variant: TextForms): Comparison {
  if (input.compact === '' || variant.compact === '') return { verdict: 'incorrect', similarity: 0 }
  if (input.compact === variant.compact || input.sortedCompact === variant.sortedCompact) {
    return { verdict: 'correct', similarity: 1 }
  }
  // A purely numeric value ("1999") is a different value, not a typo, unless identical.
  if (ALL_DIGITS_RE.test(input.compact) || ALL_DIGITS_RE.test(variant.compact)) {
    return { verdict: 'incorrect', similarity: 0 }
  }
  const inputLength = codePointLength(input.compact)
  const variantLength = codePointLength(variant.compact)
  const maxLength = Math.max(inputLength, variantLength)

  let edits = osaDistance(input.compact, variant.compact)
  if (input.tokens.length > 1 || variant.tokens.length > 1) {
    edits = Math.min(edits, osaDistance(input.sortedCompact, variant.sortedCompact))
  }
  const sim = 1 - edits / maxLength

  const isShort = Math.min(inputLength, variantLength) <= MATCH_THRESHOLDS.shortMaxLength
  const numbersAgree = sameList(input.numbers, variant.numbers)
  if (!isShort && numbersAgree && edits <= allowedEdits(maxLength)) {
    return { verdict: 'correct', similarity: sim }
  }
  if (sim >= MATCH_THRESHOLDS.closeMinSimilarity) return { verdict: 'close', similarity: sim }
  return { verdict: 'incorrect', similarity: Math.max(0, sim) }
}

const ALL_DIGITS_RE = /^\d+$/

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}
