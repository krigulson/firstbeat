import { describe, expect, it } from 'vitest'
import type { CriterionId } from '@firstbeat/shared'
import { evaluateAnswer } from '../src'
import { KEYS } from './fixtures'

const ALL: CriterionId[] = ['title', 'artist', 'year']

describe('evaluateAnswer', () => {
  it('evaluates every listed criterion', () => {
    const result = evaluateAnswer(
      { title: ' Bohemian Rapsody ', artist: 'queen', year: '1975' },
      KEYS.bohemian,
      { criteria: ALL, yearTolerance: 0 },
    )
    expect(result).toEqual({
      title: {
        criterion: 'title',
        attempted: true,
        verdict: 'correct',
        similarity: expect.any(Number),
        expected: 'Bohemian Rhapsody',
        submitted: 'Bohemian Rapsody',
      },
      artist: {
        criterion: 'artist',
        attempted: true,
        verdict: 'correct',
        similarity: 1,
        expected: 'Queen',
        submitted: 'queen',
      },
      year: {
        criterion: 'year',
        attempted: true,
        verdict: 'correct',
        similarity: 1,
        expected: '1975',
        submitted: '1975',
      },
    })
  })

  it('only evaluates the listed criteria and ignores other fields', () => {
    const result = evaluateAnswer(
      { title: 'Bohemian Rhapsody', artist: 'Queen', year: '1975' },
      KEYS.bohemian,
      { criteria: ['artist'], yearTolerance: 0 },
    )
    expect(Object.keys(result)).toEqual(['artist'])
    expect(
      evaluateAnswer({ title: 'x' }, KEYS.bohemian, { criteria: [], yearTolerance: 0 }),
    ).toEqual({})
  })

  it('ignores duplicate criteria', () => {
    const result = evaluateAnswer({ title: 'Halo' }, KEYS.halo, {
      criteria: ['title', 'title'],
      yearTolerance: 0,
    })
    expect(Object.keys(result)).toEqual(['title'])
  })

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['spaces', '   '],
    ['tabs and newlines', '\t\n'],
    ['non-breaking spaces', ' 　'],
    ['zero-width characters', '​‍﻿'],
  ])('a %s field is not attempted', (_label, value) => {
    const result = evaluateAnswer({ title: value, artist: value, year: value }, KEYS.bohemian, {
      criteria: ALL,
      yearTolerance: 0,
    })
    for (const criterion of ALL) {
      expect(result[criterion]).toMatchObject({
        attempted: false,
        verdict: 'not_attempted',
        similarity: 0,
        submitted: '',
      })
    }
  })

  it('treats punctuation-only or emoji-only text as an attempt that is incorrect', () => {
    const result = evaluateAnswer({ title: '???', artist: '🎤', year: '!' }, KEYS.bohemian, {
      criteria: ALL,
      yearTolerance: 0,
    })
    expect(result.title).toMatchObject({ attempted: true, verdict: 'incorrect' })
    expect(result.artist).toMatchObject({ attempted: true, verdict: 'incorrect' })
    expect(result.year).toMatchObject({ attempted: true, verdict: 'incorrect' })
  })

  it('passes through close verdicts for text criteria', () => {
    const result = evaluateAnswer({ title: 'Hallo', artist: 'Jay-Z' }, KEYS.halo, {
      criteria: ['title', 'artist'],
      yearTolerance: 0,
    })
    expect(result.title?.verdict).toBe('close')
    expect(result.artist?.verdict).toBe('incorrect')
    const featured = evaluateAnswer({ artist: 'Jay-Z' }, KEYS.umbrella, {
      criteria: ['artist'],
      yearTolerance: 0,
    })
    expect(featured.artist?.verdict).toBe('close')
    expect(featured.artist?.expected).toBe('Rihanna, Jay-Z')
  })

  it('applies the year tolerance and never returns close for the year', () => {
    const exact = { criteria: ['year'] as CriterionId[], yearTolerance: 0 }
    const loose = { criteria: ['year'] as CriterionId[], yearTolerance: 2 }
    expect(evaluateAnswer({ year: '1977' }, KEYS.bohemian, exact).year?.verdict).toBe('incorrect')
    expect(evaluateAnswer({ year: '1977' }, KEYS.bohemian, loose).year?.verdict).toBe('correct')
    expect(evaluateAnswer({ year: "'73" }, KEYS.bohemian, loose).year?.verdict).toBe('correct')
    expect(evaluateAnswer({ year: '1972' }, KEYS.bohemian, loose).year).toMatchObject({
      verdict: 'incorrect',
      similarity: 0,
    })
  })

  it('marks the year incorrect and expected empty when the key year is unknown', () => {
    const result = evaluateAnswer({ year: '2001' }, KEYS.noYear, {
      criteria: ['year'],
      yearTolerance: 5,
    })
    expect(result.year).toEqual({
      criterion: 'year',
      attempted: true,
      verdict: 'incorrect',
      similarity: 0,
      expected: '',
      submitted: '2001',
    })
  })

  it('joins multiple artists for the expected value', () => {
    const result = evaluateAnswer({ artist: 'Lil Nas X' }, KEYS.oldTownRoad, {
      criteria: ['artist'],
      yearTolerance: 0,
    })
    expect(result.artist).toMatchObject({
      verdict: 'correct',
      expected: 'Lil Nas X, Billy Ray Cyrus',
    })
  })

  it('handles a 120-character answer in every field', () => {
    const long = 'Bohemian Rhapsody '.repeat(7).slice(0, 120)
    const result = evaluateAnswer(
      { title: long, artist: long, year: long.slice(0, 8) },
      KEYS.bohemian,
      {
        criteria: ALL,
        yearTolerance: 0,
      },
    )
    expect(result.title?.verdict).toBe('incorrect')
    expect(result.artist?.verdict).toBe('incorrect')
    expect(result.year?.verdict).toBe('incorrect')
    expect(result.title?.submitted).toBe(long.trim())
  })

  it('rejects a different song by the same artist', () => {
    const result = evaluateAnswer(
      { title: 'Radio Ga Ga', artist: 'Queen', year: '1984' },
      KEYS.bohemian,
      {
        criteria: ALL,
        yearTolerance: 0,
      },
    )
    expect(result.title?.verdict).toBe('incorrect')
    expect(result.artist?.verdict).toBe('correct')
    expect(result.year?.verdict).toBe('incorrect')
  })

  it('is deterministic', () => {
    const run = () =>
      evaluateAnswer({ title: 'Kaime katuseid moda', artist: 'smiler', year: '05' }, KEYS.smilers, {
        criteria: ALL,
        yearTolerance: 0,
      })
    expect(run()).toEqual(run())
  })
})
