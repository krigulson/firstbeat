import { describe, expect, it } from 'vitest'
import { normalizeText } from '../src'
import {
  MATCH_THRESHOLDS,
  compareForms,
  formsFromTokens,
  osaDistance,
  similarity,
} from '../src/similarity'

const forms = (text: string) => formsFromTokens(normalizeText(text).split(' ').filter(Boolean))

describe('osaDistance', () => {
  it.each([
    ['', '', 0],
    ['abc', '', 3],
    ['', 'abc', 3],
    ['abc', 'abc', 0],
    ['kitten', 'sitting', 3],
    ['ca', 'ac', 1], // adjacent transposition
    ['abcd', 'acbd', 1],
    ['ca', 'abc', 3], // OSA (not unrestricted Damerau) distance
    ['flaw', 'lawn', 2],
    ['õun', 'oun', 1], // code points, not bytes
    ['😀a', 'a', 1], // astral code point counts once
    ['rhapsody', 'rapsody', 1],
  ])('%j ↔ %j = %d', (a, b, expected) => {
    expect(osaDistance(a, b)).toBe(expected)
    expect(osaDistance(b, a)).toBe(expected)
  })
})

describe('similarity', () => {
  it('is 1 for identical strings (incl. empty) and 0 for disjoint ones', () => {
    expect(similarity('', '')).toBe(1)
    expect(similarity('abc', 'abc')).toBe(1)
    expect(similarity('abc', 'xyz')).toBe(0)
    expect(similarity('abc', '')).toBe(0)
  })

  it('is 1 − distance / max length', () => {
    expect(similarity('beyonce', 'beyonse')).toBeCloseTo(6 / 7)
    expect(similarity('halo', 'hello')).toBeCloseTo(0.6)
  })
})

describe('compareForms thresholds', () => {
  it('documents the thresholds', () => {
    expect(MATCH_THRESHOLDS).toEqual({
      shortMaxLength: 3,
      correctEdits: [
        { minLength: 16, edits: 3 },
        { minLength: 10, edits: 2 },
        { minLength: 5, edits: 1 },
      ],
      closeMinSimilarity: 0.7,
    })
  })

  it.each([
    // [input, variant, verdict]
    ['abcdefg', 'abcdefg', 'correct'],
    ['abcdefg', 'abcdefh', 'correct'], // 7 chars, 1 edit
    ['abcdef', 'abcdeg', 'correct'], // 6 chars, 1 edit
    ['abcde', 'abcdf', 'correct'], // 5 chars, 1 edit
    ['abcd', 'abcde', 'correct'], // 4 typed for 5: one missing letter ("Quen")
    ['abcd', 'abce', 'close'], // 4 chars: only exact is correct → 0.75
    ['abcd', 'abef', 'incorrect'], // 4 chars, 2 edits → 0.5
    ['abc', 'abcd', 'close'], // 3 typed: short, never correct unless identical
    ['abcdefgh', 'abcdefxy', 'close'], // 8 chars, 2 edits → 0.75
    ['abcdefghij', 'abcdefghxy', 'correct'], // 10 chars, 2 edits
    ['abcdefghijklmno', 'abcdefghijklxyz', 'close'], // 15 chars, 3 edits → 0.8
    ['abcdefghijklmnop', 'abcdefghijklmxyz', 'correct'], // 16 chars, 3 edits
    ['abcdefghijklmnopqrstuvwxyzabcd', 'abcdefghijklmnopqrstuvwxyzwxyz', 'close'], // 30 chars, 4 edits: > max edits
    ['abc', 'xyz', 'incorrect'],
    ['tanel padar', 'padar tanel', 'correct'], // word order
    ['part 1', 'part 2', 'close'], // numbers differ
    ['symphony no 5', 'symphony no 9', 'close'], // long, 1 edit, but numbers differ
    ['1999', '1998', 'incorrect'], // pure numbers: exact only
    ['2000', '20000', 'incorrect'],
  ])('%j vs %j → %s', (input, variant, verdict) => {
    expect(compareForms(forms(input), forms(variant)).verdict).toBe(verdict)
  })

  it('treats spacing as irrelevant', () => {
    expect(compareForms(forms('pohja tallinn'), forms('pohjatallinn'))).toEqual({
      verdict: 'correct',
      similarity: 1,
    })
  })

  it('never matches empty forms', () => {
    expect(compareForms(forms(''), forms('')).verdict).toBe('incorrect')
    expect(compareForms(forms('abc'), forms('')).verdict).toBe('incorrect')
  })
})
