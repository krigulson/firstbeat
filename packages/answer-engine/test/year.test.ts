import { describe, expect, it } from 'vitest'
import { matchYear } from '../src'
import { TWO_DIGIT_YEAR_PIVOT, parseYear } from '../src/year'

describe('parseYear', () => {
  it.each([
    ['1985', 1985],
    [' 1985 ', 1985],
    ['1985.', 1985],
    ['(1985)', 1985],
    ['~1985', 1985],
    ['１９８５', 1985], // full-width digits
    ['2024', 2024],
    ['0000', 0],
    ["'85", 1985],
    ['’85', 1985],
    ['‘85', 1985],
    ['85', 1985],
    ['99', 1999],
    ['30', 1930],
    ['29', 2029],
    ['05', 2005],
    ['00', 2000],
    ["'05", 2005],
  ])('%j → %d', (input, expected) => {
    expect(parseYear(input)).toBe(expected)
  })

  it.each([
    '',
    '   ',
    'abc',
    '5',
    '198',
    '19850',
    '1980s',
    '80s',
    "1980's",
    '1984-85',
    '1984 1985',
    '19 85',
    'c1985',
    'year 1985',
    '١٩٨٥', // non-ASCII digits are not accepted
    '🎵',
  ])('%j → null', (input) => {
    expect(parseYear(input)).toBeNull()
  })

  it('uses a fixed pivot that does not depend on the clock', () => {
    expect(TWO_DIGIT_YEAR_PIVOT).toBe(30)
  })
})

describe('matchYear', () => {
  it.each<[string, number, number, 'correct' | 'incorrect', number | null]>([
    ['1985', 1985, 0, 'correct', 0],
    ['1986', 1985, 0, 'incorrect', 1],
    ['1984', 1985, 0, 'incorrect', -1],
    ['1986', 1985, 1, 'correct', 1],
    ['1984', 1985, 1, 'correct', -1],
    ['1987', 1985, 1, 'incorrect', 2],
    ['1983', 1985, 2, 'correct', -2],
    ['1980', 1985, 5, 'correct', -5],
    ['1979', 1985, 5, 'incorrect', -6],
    ["'85", 1985, 0, 'correct', 0],
    ['86', 1985, 1, 'correct', 1],
    ['05', 2005, 0, 'correct', 0],
    ['05', 1905, 0, 'incorrect', 100],
  ])('%j vs %d ±%d → %s (delta %s)', (input, year, tolerance, verdict, delta) => {
    expect(matchYear(input, year, tolerance)).toEqual({
      verdict,
      parsedYear: year + (delta ?? 0),
      delta,
    })
  })

  it('is incorrect with parsedYear set when the key year is unknown', () => {
    expect(matchYear('1985', null, 5)).toEqual({
      verdict: 'incorrect',
      parsedYear: 1985,
      delta: null,
    })
  })

  it('is incorrect with parsedYear null for unparseable input', () => {
    expect(matchYear('eighties', 1985, 5)).toEqual({
      verdict: 'incorrect',
      parsedYear: null,
      delta: null,
    })
    expect(matchYear('', 1985, 5)).toEqual({ verdict: 'incorrect', parsedYear: null, delta: null })
  })

  it('sanitizes the tolerance', () => {
    expect(matchYear('1986', 1985, -3).verdict).toBe('incorrect')
    expect(matchYear('1985', 1985, -3).verdict).toBe('correct')
    expect(matchYear('1986', 1985, Number.NaN).verdict).toBe('incorrect')
    expect(matchYear('1986', 1985, 1.9).verdict).toBe('correct')
    expect(matchYear('1987', 1985, 1.9).verdict).toBe('incorrect')
    expect(matchYear('1999', 1985, Number.POSITIVE_INFINITY).verdict).toBe('incorrect')
  })
})
