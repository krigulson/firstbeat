/**
 * Release-year parsing and matching.
 *
 * Accepted inputs (after Unicode NFKC, so full-width digits work), optionally surrounded by
 * punctuation/whitespace but never by letters:
 *  - exactly one 4-digit number: "1985", "~1985", "(1985)"
 *  - exactly one 2-digit number: "85", "'85", "’85"  → expanded with a fixed pivot (no clock):
 *      00–29 → 2000–2029, 30–99 → 1930–1999
 * Rejected (parsedYear null): decades ("1980s", "80s"), ranges ("1984-85"), several numbers,
 * 1-, 3- or 5+-digit numbers, anything with letters.
 */

/** Two-digit years ≥ this pivot are 19xx, below it 20xx. */
export const TWO_DIGIT_YEAR_PIVOT = 30

const ACCEPTED_YEAR_RE = /^[^\p{L}\p{N}]*(\d{4}|\d{2})[^\p{L}\p{N}]*$/u

export function parseYear(input: string): number | null {
  const text = input.normalize('NFKC').trim()
  const match = ACCEPTED_YEAR_RE.exec(text)
  const digits = match?.[1]
  if (digits === undefined) return null
  const value = Number.parseInt(digits, 10)
  if (digits.length === 4) return value
  return value >= TWO_DIGIT_YEAR_PIVOT ? 1900 + value : 2000 + value
}

/** Non-finite or negative tolerances count as 0; fractional ones are floored. */
function sanitizeTolerance(tolerance: number): number {
  return Number.isFinite(tolerance) ? Math.max(0, Math.floor(tolerance)) : 0
}

/**
 * `delta` is `parsedYear − year` (signed; null if either side is unknown). Correct when
 * |delta| ≤ tolerance. If the key's year is null the verdict is always 'incorrect' (the game engine
 * closes the year criterion for such tracks), but `parsedYear` is still reported.
 */
export function matchYear(
  input: string,
  year: number | null,
  tolerance: number,
): { verdict: 'correct' | 'incorrect'; parsedYear: number | null; delta: number | null } {
  const parsedYear = parseYear(input)
  if (parsedYear === null || year === null || !Number.isFinite(year)) {
    return { verdict: 'incorrect', parsedYear, delta: null }
  }
  const delta = parsedYear - year
  const verdict = Math.abs(delta) <= sanitizeTolerance(tolerance) ? 'correct' : 'incorrect'
  return { verdict, parsedYear, delta }
}
