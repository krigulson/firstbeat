import { describe, expect, it } from 'vitest'
import type { CriterionId, CriterionStatus, CriterionVerdict } from '@firstbeat/shared'
import { applyScoreDelta, computeAward, type AwardInput } from '../src'

type Criteria = AwardInput['criteria']

const OPEN: Criteria = [
  { id: 'title', points: 10, status: 'open' },
  { id: 'artist', points: 5, status: 'open' },
  { id: 'year', points: 5, status: 'open' },
]

function criteria(status: Partial<Record<CriterionId, CriterionStatus>>): Criteria {
  return OPEN.map((c) => ({ ...c, status: status[c.id] ?? c.status }))
}

function input(overrides: Partial<AwardInput> = {}): AwardInput {
  return {
    criteria: OPEN,
    verdicts: {},
    settings: {
      wrongAnswerPenalty: 0,
      speedBonus: { enabled: false, maxPoints: 5 },
      clipDurationSec: 10,
    },
    reactionMs: 2_000,
    isFirstBuzzOfRound: true,
    ...overrides,
  }
}

const withBonus = (maxPoints = 5) => ({
  wrongAnswerPenalty: 0,
  speedBonus: { enabled: true, maxPoints },
  clipDurationSec: 10,
})

const withPenalty = (wrongAnswerPenalty: number) => ({
  wrongAnswerPenalty,
  speedBonus: { enabled: false, maxPoints: 5 },
  clipDurationSec: 10,
})

describe('computeAward — criteria', () => {
  it('awards every open criterion judged correct', () => {
    expect(
      computeAward(input({ verdicts: { title: 'correct', artist: 'correct', year: 'correct' } })),
    ).toEqual({
      awarded: ['title', 'artist', 'year'],
      criterionPoints: 20,
      speedBonus: 0,
      penalty: 0,
      total: 20,
    })
  })

  it.each<[Partial<Record<CriterionId, CriterionVerdict>>, CriterionId[], number]>([
    [{ title: 'correct' }, ['title'], 10],
    [{ artist: 'correct' }, ['artist'], 5],
    [{ title: 'correct', artist: 'incorrect' }, ['title'], 10],
    [{ title: 'incorrect', artist: 'correct', year: 'not_attempted' }, ['artist'], 5],
    [{ title: 'not_attempted', artist: 'not_attempted' }, [], 0],
    [{}, [], 0],
  ])('%j → %j (%d points)', (verdicts, awarded, points) => {
    const result = computeAward(input({ verdicts }))
    expect(result.awarded).toEqual(awarded)
    expect(result.criterionPoints).toBe(points)
    expect(result.total).toBe(points)
  })

  it('never awards a criterion that is already awarded or closed', () => {
    const result = computeAward(
      input({
        criteria: criteria({ title: 'awarded', year: 'closed' }),
        verdicts: { title: 'correct', artist: 'correct', year: 'correct' },
      }),
    )
    expect(result).toEqual({
      awarded: ['artist'],
      criterionPoints: 5,
      speedBonus: 0,
      penalty: 0,
      total: 5,
    })
  })

  it('awards nothing when every criterion is already resolved', () => {
    const result = computeAward(
      input({
        criteria: criteria({ title: 'awarded', artist: 'awarded', year: 'closed' }),
        verdicts: { title: 'correct', artist: 'correct', year: 'correct' },
      }),
    )
    expect(result).toEqual({ awarded: [], criterionPoints: 0, speedBonus: 0, penalty: 0, total: 0 })
  })

  it('uses the points configured per criterion', () => {
    const custom: Criteria = [
      { id: 'title', points: 50, status: 'open' },
      { id: 'artist', points: 1, status: 'open' },
    ]
    expect(
      computeAward(input({ criteria: custom, verdicts: { title: 'correct', artist: 'correct' } }))
        .total,
    ).toBe(51)
  })

  it('ignores verdicts for criteria that are not in the round', () => {
    const titleOnly: Criteria = [{ id: 'title', points: 10, status: 'open' }]
    const result = computeAward(
      input({ criteria: titleOnly, verdicts: { title: 'incorrect', year: 'correct' } }),
    )
    expect(result.awarded).toEqual([])
    expect(result.criterionPoints).toBe(0)
  })

  it('ignores duplicate criterion entries', () => {
    const duplicated: Criteria = [
      { id: 'title', points: 10, status: 'open' },
      { id: 'title', points: 10, status: 'open' },
    ]
    expect(
      computeAward(input({ criteria: duplicated, verdicts: { title: 'correct' } })),
    ).toMatchObject({
      awarded: ['title'],
      criterionPoints: 10,
    })
  })
})

describe('computeAward — speed bonus', () => {
  it.each([
    // reactionMs, maxPoints, expected  (clip = 10 s)
    [0, 5, 5],
    [1, 5, 5],
    [2_000, 5, 4], // 5 × 0.8 = 4 exactly (no floating-point ceil to 5)
    [2_001, 5, 4],
    [1_999, 5, 5],
    [5_000, 5, 3], // ceil(2.5)
    [8_000, 5, 1],
    [9_999, 5, 1], // any time left → at least 1
    [10_000, 5, 0], // clip over
    [12_000, 5, 0], // during the grace period
    [-500, 5, 5], // clamped, never above maxPoints
    [3_000, 20, 14],
    [7_000, 3, 1], // ceil(0.9)
    [6_000, 1, 1],
  ])('reaction %d ms, max %d → %d', (reactionMs, maxPoints, expected) => {
    const result = computeAward(
      input({ verdicts: { title: 'correct' }, settings: withBonus(maxPoints), reactionMs }),
    )
    expect(result.speedBonus).toBe(expected)
    expect(result.total).toBe(10 + expected)
  })

  it('scales with the clip duration', () => {
    const settings = { ...withBonus(10), clipDurationSec: 30 }
    expect(
      computeAward(input({ verdicts: { artist: 'correct' }, settings, reactionMs: 15_000 }))
        .speedBonus,
    ).toBe(5)
  })

  it('is not given when disabled', () => {
    expect(computeAward(input({ verdicts: { title: 'correct' }, reactionMs: 0 })).speedBonus).toBe(
      0,
    )
  })

  it('is not given for steals', () => {
    const result = computeAward(
      input({
        verdicts: { title: 'correct' },
        settings: withBonus(),
        isFirstBuzzOfRound: false,
        reactionMs: 0,
      }),
    )
    expect(result.speedBonus).toBe(0)
    expect(result.total).toBe(10)
  })

  it('is not given when nothing was awarded', () => {
    const wrong = computeAward(
      input({ verdicts: { title: 'incorrect' }, settings: withBonus(), reactionMs: 0 }),
    )
    expect(wrong.speedBonus).toBe(0)
    const alreadyAwarded = computeAward(
      input({
        criteria: criteria({ title: 'awarded' }),
        verdicts: { title: 'correct' },
        settings: withBonus(),
        reactionMs: 0,
      }),
    )
    expect(alreadyAwarded.speedBonus).toBe(0)
  })

  it('is given once per attempt, not per criterion', () => {
    const result = computeAward(
      input({
        verdicts: { title: 'correct', artist: 'correct', year: 'correct' },
        settings: withBonus(),
        reactionMs: 0,
      }),
    )
    expect(result.speedBonus).toBe(5)
    expect(result.total).toBe(25)
  })

  it('is 0 for non-finite reaction times', () => {
    for (const reactionMs of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        computeAward(input({ verdicts: { title: 'correct' }, settings: withBonus(), reactionMs }))
          .speedBonus,
      ).toBe(0)
    }
  })
})

describe('computeAward — wrong answer penalty', () => {
  it('applies when every attempted criterion is wrong', () => {
    expect(
      computeAward(input({ verdicts: { title: 'incorrect' }, settings: withPenalty(3) })),
    ).toEqual({
      awarded: [],
      criterionPoints: 0,
      speedBonus: 0,
      penalty: 3,
      total: -3,
    })
    const allWrong = computeAward(
      input({
        verdicts: { title: 'incorrect', artist: 'incorrect', year: 'not_attempted' },
        settings: withPenalty(2),
      }),
    )
    expect(allWrong.penalty).toBe(2) // once per attempt
  })

  it('does not apply when at least one criterion is correct', () => {
    const result = computeAward(
      input({ verdicts: { title: 'incorrect', artist: 'correct' }, settings: withPenalty(3) }),
    )
    expect(result.penalty).toBe(0)
    expect(result.total).toBe(5)
  })

  it('does not apply to an empty submission', () => {
    for (const verdicts of [
      {},
      { title: 'not_attempted', artist: 'not_attempted', year: 'not_attempted' },
    ] as const) {
      expect(computeAward(input({ verdicts, settings: withPenalty(5) })).penalty).toBe(0)
    }
  })

  it('does not apply when disabled (0)', () => {
    expect(
      computeAward(input({ verdicts: { title: 'incorrect' }, settings: withPenalty(0) })).penalty,
    ).toBe(0)
  })

  it('only counts verdicts of open criteria', () => {
    const result = computeAward(
      input({
        criteria: criteria({ year: 'closed', title: 'awarded' }),
        verdicts: { title: 'incorrect', year: 'incorrect' },
        settings: withPenalty(4),
      }),
    )
    expect(result.penalty).toBe(0)
  })

  it('applies when a correct verdict targets an already awarded criterion only', () => {
    const result = computeAward(
      input({
        criteria: criteria({ title: 'awarded' }),
        verdicts: { title: 'correct', artist: 'incorrect' },
        settings: withPenalty(2),
      }),
    )
    expect(result).toMatchObject({ awarded: [], penalty: 2, total: -2 })
  })

  it('never combines with a speed bonus', () => {
    const result = computeAward(
      input({
        verdicts: { title: 'incorrect' },
        settings: {
          wrongAnswerPenalty: 3,
          speedBonus: { enabled: true, maxPoints: 5 },
          clipDurationSec: 10,
        },
        reactionMs: 0,
      }),
    )
    expect(result).toMatchObject({ speedBonus: 0, penalty: 3, total: -3 })
  })
})

describe('computeAward — total', () => {
  it('is criterionPoints + speedBonus − penalty', () => {
    const cases: AwardInput[] = [
      input({
        verdicts: { title: 'correct', year: 'incorrect' },
        settings: withBonus(),
        reactionMs: 4_000,
      }),
      input({ verdicts: { year: 'incorrect' }, settings: withPenalty(7) }),
      input({ verdicts: { artist: 'correct' } }),
    ]
    for (const c of cases) {
      const r = computeAward(c)
      expect(r.total).toBe(r.criterionPoints + r.speedBonus - r.penalty)
    }
  })
})

describe('applyScoreDelta', () => {
  it.each([
    [0, 10, 10],
    [10, 5, 15],
    [10, -3, 7],
    [10, -10, 0],
    [2, -5, 0],
    [0, -5, 0],
    [0, 0, 0],
    [5, Number.NaN, 5],
    [5, Number.NEGATIVE_INFINITY, 5],
  ])('%d + %d → %d', (current, delta, expected) => {
    expect(applyScoreDelta(current, delta)).toBe(expected)
  })
})
