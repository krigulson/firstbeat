import { describe, expect, it } from 'vitest'
import type { CriterionId, CriterionVerdict } from '@firstbeat/shared'
import { computeGameResults, rankScores, type RoundRecord } from '../src'

type Attempt = RoundRecord['attempts'][number]

function attempt(
  playerId: string,
  verdicts: Partial<Record<CriterionId, CriterionVerdict>>,
  overrides: Partial<Attempt> = {},
): Attempt {
  return { playerId, reactionMs: 3_000, isFirstBuzz: true, verdicts, points: 0, ...overrides }
}

function round(
  roundNumber: number,
  djId: string,
  attempts: Attempt[],
  roundPoints: Record<string, number> = {},
): RoundRecord {
  return { roundNumber, djId, attempts, roundPoints }
}

const players = (...entries: Array<[id: string, score: number]>) =>
  entries.map(([id, score], seat) => ({ id, score, seat }))

describe('rankScores', () => {
  it('uses standard competition ranking (1,1,3)', () => {
    expect(
      rankScores([
        { playerId: 'a', score: 10, seat: 0 },
        { playerId: 'b', score: 30, seat: 1 },
        { playerId: 'c', score: 30, seat: 2 },
        { playerId: 'd', score: 5, seat: 3 },
      ]),
    ).toEqual([
      { playerId: 'b', rank: 1, score: 30 },
      { playerId: 'c', rank: 1, score: 30 },
      { playerId: 'a', rank: 3, score: 10 },
      { playerId: 'd', rank: 4, score: 5 },
    ])
  })

  it('orders ties by seat, regardless of input order', () => {
    expect(
      rankScores([
        { playerId: 'late', score: 7, seat: 5 },
        { playerId: 'early', score: 7, seat: 1 },
        { playerId: 'mid', score: 7, seat: 3 },
      ]),
    ).toEqual([
      { playerId: 'early', rank: 1, score: 7 },
      { playerId: 'mid', rank: 1, score: 7 },
      { playerId: 'late', rank: 1, score: 7 },
    ])
  })

  it('handles multiple tie groups and zero scores', () => {
    const ranks = rankScores([
      { playerId: 'a', score: 0, seat: 0 },
      { playerId: 'b', score: 20, seat: 1 },
      { playerId: 'c', score: 0, seat: 2 },
      { playerId: 'd', score: 20, seat: 3 },
      { playerId: 'e', score: 10, seat: 4 },
    ])
    expect(ranks.map((r) => [r.playerId, r.rank])).toEqual([
      ['b', 1],
      ['d', 1],
      ['e', 3],
      ['a', 4],
      ['c', 4],
    ])
  })

  it('handles empty and single inputs and does not mutate the input', () => {
    expect(rankScores([])).toEqual([])
    const input = [
      { playerId: 'b', score: 1, seat: 1 },
      { playerId: 'a', score: 2, seat: 0 },
    ]
    rankScores(input)
    expect(input[0]?.playerId).toBe('b')
    expect(rankScores([{ playerId: 'x', score: 0, seat: 0 }])).toEqual([
      { playerId: 'x', rank: 1, score: 0 },
    ])
  })
})

describe('computeGameResults', () => {
  it('handles a game with no rounds and includes every player', () => {
    const results = computeGameResults({
      gameNumber: 2,
      finishedAt: 1_700_000_000_000,
      players: players(['a', 0], ['b', 0]),
      rounds: [],
    })
    expect(results).toEqual({
      gameNumber: 2,
      finishedAt: 1_700_000_000_000,
      roundsPlayed: 0,
      ranking: [
        { playerId: 'a', rank: 1, score: 0 },
        { playerId: 'b', rank: 1, score: 0 },
      ],
      stats: ['a', 'b'].map((playerId) => ({
        playerId,
        score: 0,
        correctAnswers: 0,
        attempts: 0,
        accuracy: null,
        fastestCorrectMs: null,
        longestStreak: 0,
        roundsWon: 0,
        djRounds: 0,
      })),
      highlights: {
        fastestCorrect: null,
        mostCorrect: null,
        longestStreak: null,
        bestAccuracy: null,
      },
    })
  })

  it('handles no players', () => {
    const results = computeGameResults({ gameNumber: 1, finishedAt: 0, players: [], rounds: [] })
    expect(results.ranking).toEqual([])
    expect(results.stats).toEqual([])
  })

  it('computes per-player statistics over a full game', () => {
    const rounds: RoundRecord[] = [
      // R1: DJ a. b gets title+artist fast; c steals year.
      round(
        1,
        'a',
        [
          attempt(
            'b',
            { title: 'correct', artist: 'correct', year: 'incorrect' },
            { reactionMs: 1_200, points: 15 },
          ),
          attempt('c', { year: 'correct' }, { reactionMs: 6_000, isFirstBuzz: false, points: 5 }),
        ],
        { b: 15, c: 5 },
      ),
      // R2: DJ b. c answers everything wrong; a gets the title on a steal.
      round(
        2,
        'b',
        [
          attempt(
            'c',
            { title: 'incorrect', artist: 'incorrect' },
            { reactionMs: 900, points: -2 },
          ),
          attempt(
            'a',
            { title: 'correct', artist: 'not_attempted' },
            { reactionMs: 4_000, isFirstBuzz: false, points: 10 },
          ),
        ],
        { c: -2, a: 10 },
      ),
      // R3: DJ c. b gets the artist; nobody else buzzes.
      round(
        3,
        'c',
        [attempt('b', { title: 'incorrect', artist: 'correct' }, { reactionMs: 2_500, points: 5 })],
        { b: 5 },
      ),
      // R4: DJ a. nobody buzzes.
      round(4, 'a', [], {}),
    ]
    const results = computeGameResults({
      gameNumber: 1,
      finishedAt: 42,
      players: players(['a', 10], ['b', 20], ['c', 3]),
      rounds,
    })
    expect(results.roundsPlayed).toBe(4)
    expect(results.ranking).toEqual([
      { playerId: 'b', rank: 1, score: 20 },
      { playerId: 'a', rank: 2, score: 10 },
      { playerId: 'c', rank: 3, score: 3 },
    ])
    expect(results.stats).toEqual([
      {
        playerId: 'b',
        score: 20,
        correctAnswers: 3,
        attempts: 5,
        accuracy: 3 / 5,
        fastestCorrectMs: 1_200,
        longestStreak: 1, // R1 yes, R2 DJ (no), R3 yes
        roundsWon: 2, // R1, R3
        djRounds: 1,
      },
      {
        playerId: 'a',
        score: 10,
        correctAnswers: 1,
        attempts: 1,
        accuracy: 1,
        fastestCorrectMs: 4_000,
        longestStreak: 1,
        roundsWon: 1, // R2
        djRounds: 2,
      },
      {
        playerId: 'c',
        score: 3,
        correctAnswers: 1,
        attempts: 3,
        accuracy: 1 / 3,
        fastestCorrectMs: 6_000, // the 900 ms attempt had nothing correct
        longestStreak: 1,
        roundsWon: 0,
        djRounds: 1,
      },
    ])
    expect(results.highlights).toEqual({
      fastestCorrect: { playerId: 'b', ms: 1_200 },
      mostCorrect: { playerId: 'b', count: 3 },
      longestStreak: { playerId: 'a', length: 1 }, // all tied at 1 → lowest seat
      bestAccuracy: { playerId: 'a', accuracy: 1 },
    })
  })

  describe('longest streak', () => {
    const scoring = (id: string) => attempt(id, { title: 'correct' })
    const missing = (id: string) => attempt(id, { title: 'incorrect' })

    it('counts consecutive rounds with at least one correct criterion', () => {
      const rounds = [
        round(1, 'x', [scoring('a')]),
        round(2, 'x', [scoring('a')]),
        round(3, 'x', [missing('a')]),
        round(4, 'x', [scoring('a')]),
        round(5, 'x', [scoring('a')]),
        round(6, 'x', [scoring('a')]),
        round(7, 'x', []),
        round(8, 'x', [scoring('a')]),
      ]
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0], ['x', 0]),
        rounds,
      })
      expect(results.stats.find((s) => s.playerId === 'a')?.longestStreak).toBe(3)
    })

    it('is broken by rounds the player sat out, including DJ rounds', () => {
      const rounds = [
        round(1, 'x', [scoring('a')]),
        round(2, 'a', [scoring('x')]),
        round(3, 'x', [scoring('a')]),
      ]
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0], ['x', 0]),
        rounds,
      })
      expect(results.stats.find((s) => s.playerId === 'a')?.longestStreak).toBe(1)
    })

    it('uses round numbers, not input order, and is broken by gaps', () => {
      const shuffled = [
        round(3, 'x', [scoring('a')]),
        round(1, 'x', [scoring('a')]),
        round(2, 'x', [scoring('a')]),
      ]
      const ordered = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds: shuffled,
      })
      expect(ordered.stats[0]?.longestStreak).toBe(3)

      const gap = [
        round(1, 'x', [scoring('a')]),
        round(2, 'x', [scoring('a')]),
        round(4, 'x', [scoring('a')]),
      ]
      const withGap = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds: gap,
      })
      expect(withGap.stats[0]?.longestStreak).toBe(2)
    })

    it('counts a round once even with several correct attempts', () => {
      const rounds = [
        round(1, 'x', [
          attempt('a', { title: 'correct' }),
          attempt('a', { artist: 'correct' }, { isFirstBuzz: false }),
        ]),
        round(2, 'x', [scoring('a')]),
      ]
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds,
      })
      expect(results.stats[0]).toMatchObject({ longestStreak: 2, correctAnswers: 3, attempts: 3 })
    })

    it('merges records that share a round number', () => {
      const rounds = [
        round(1, 'x', [scoring('a')], { a: 10 }),
        round(1, 'x', [scoring('b')], { b: 10 }),
      ]
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0], ['b', 0], ['x', 0]),
        rounds,
      })
      expect(results.roundsPlayed).toBe(1)
      expect(results.stats.find((s) => s.playerId === 'x')?.djRounds).toBe(1)
      expect(results.stats.find((s) => s.playerId === 'a')?.roundsWon).toBe(1)
      expect(results.stats.find((s) => s.playerId === 'b')?.roundsWon).toBe(1)
    })
  })

  describe('rounds won', () => {
    const run = (roundPoints: Record<string, number>) =>
      computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0], ['b', 0], ['c', 0]),
        rounds: [round(1, 'c', [], roundPoints)],
      }).stats.map((s) => [s.playerId, s.roundsWon])

    it('goes to the strictly highest positive round points', () => {
      expect(run({ a: 15, b: 5 })).toEqual([
        ['a', 1],
        ['b', 0],
        ['c', 0],
      ])
    })

    it('goes to every tied player', () => {
      expect(run({ a: 10, b: 10, c: 3 })).toEqual([
        ['a', 1],
        ['b', 1],
        ['c', 0],
      ])
    })

    it('goes to nobody when no one scored positively', () => {
      expect(run({})).toEqual([
        ['a', 0],
        ['b', 0],
        ['c', 0],
      ])
      expect(run({ a: 0, b: -3 })).toEqual([
        ['a', 0],
        ['b', 0],
        ['c', 0],
      ])
    })

    it('can go to a player who is no longer in the game without crediting anyone else', () => {
      expect(run({ gone: 20, a: 10 })).toEqual([
        ['a', 0],
        ['b', 0],
        ['c', 0],
      ])
    })
  })

  describe('accuracy and attempts', () => {
    it('counts criteria, not attempts, and ignores not_attempted', () => {
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds: [
          round(1, 'x', [
            attempt('a', { title: 'correct', artist: 'incorrect', year: 'not_attempted' }),
          ]),
          round(2, 'x', [attempt('a', { title: 'not_attempted', artist: 'not_attempted' })]),
          round(3, 'x', [attempt('a', {})]),
        ],
      })
      expect(results.stats[0]).toMatchObject({ correctAnswers: 1, attempts: 2, accuracy: 0.5 })
    })

    it('is null for a player who only submitted empty answers', () => {
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds: [round(1, 'x', [attempt('a', { title: 'not_attempted' })])],
      })
      expect(results.stats[0]).toMatchObject({
        attempts: 0,
        accuracy: null,
        fastestCorrectMs: null,
      })
      expect(results.highlights.bestAccuracy).toBeNull()
    })

    it('is 0 (and no highlight) when every attempt was wrong', () => {
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds: [round(1, 'x', [attempt('a', { title: 'incorrect' })])],
      })
      expect(results.stats[0]?.accuracy).toBe(0)
      expect(results.highlights).toEqual({
        fastestCorrect: null,
        mostCorrect: null,
        longestStreak: null,
        bestAccuracy: null,
      })
    })
  })

  describe('highlights', () => {
    it('breaks ties by the lower seat', () => {
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: [
          { id: 'late', score: 10, seat: 4 },
          { id: 'early', score: 10, seat: 1 },
        ],
        rounds: [
          round(1, 'x', [
            attempt('late', { title: 'correct' }, { reactionMs: 2_000 }),
            attempt('early', { artist: 'correct' }, { reactionMs: 2_000, isFirstBuzz: false }),
          ]),
        ],
      })
      expect(results.highlights).toEqual({
        fastestCorrect: { playerId: 'early', ms: 2_000 },
        mostCorrect: { playerId: 'early', count: 1 },
        longestStreak: { playerId: 'early', length: 1 },
        bestAccuracy: { playerId: 'early', accuracy: 1 },
      })
    })

    it('picks the best value across players', () => {
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0], ['b', 0]),
        rounds: [
          round(1, 'x', [
            attempt('a', { title: 'correct', artist: 'incorrect' }, { reactionMs: 5_000 }),
          ]),
          round(2, 'x', [attempt('b', { title: 'correct' }, { reactionMs: 800 })]),
          round(3, 'x', [
            attempt('a', { title: 'correct', artist: 'correct' }, { reactionMs: 3_000 }),
          ]),
          round(4, 'x', [attempt('a', { year: 'correct' }, { reactionMs: 4_000 })]),
        ],
      })
      expect(results.highlights).toEqual({
        fastestCorrect: { playerId: 'b', ms: 800 },
        mostCorrect: { playerId: 'a', count: 4 },
        longestStreak: { playerId: 'a', length: 2 },
        bestAccuracy: { playerId: 'b', accuracy: 1 },
      })
    })

    it('ignores attempts by players who are not in the player list', () => {
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds: [round(1, 'x', [attempt('ghost', { title: 'correct' }, { reactionMs: 10 })])],
      })
      expect(results.stats.map((s) => s.playerId)).toEqual(['a'])
      expect(results.highlights.fastestCorrect).toBeNull()
    })

    it('ignores invalid reaction times for the fastest correct answer', () => {
      const results = computeGameResults({
        gameNumber: 1,
        finishedAt: 0,
        players: players(['a', 0]),
        rounds: [
          round(1, 'x', [attempt('a', { title: 'correct' }, { reactionMs: Number.NaN })]),
          round(2, 'x', [attempt('a', { title: 'correct' }, { reactionMs: -5 })]),
        ],
      })
      expect(results.stats[0]?.fastestCorrectMs).toBeNull()
      expect(results.stats[0]?.correctAnswers).toBe(2)
    })
  })

  it('orders stats like the ranking and keeps players with zero activity', () => {
    const results = computeGameResults({
      gameNumber: 3,
      finishedAt: 0,
      players: [
        { id: 'idle', score: 0, seat: 0 },
        { id: 'winner', score: 25, seat: 1 },
        { id: 'joiner', score: 0, seat: 2 },
      ],
      rounds: [round(1, 'idle', [attempt('winner', { title: 'correct' })], { winner: 25 })],
    })
    expect(results.ranking.map((r) => r.playerId)).toEqual(['winner', 'idle', 'joiner'])
    expect(results.stats.map((s) => s.playerId)).toEqual(['winner', 'idle', 'joiner'])
    expect(results.stats.find((s) => s.playerId === 'joiner')).toEqual({
      playerId: 'joiner',
      score: 0,
      correctAnswers: 0,
      attempts: 0,
      accuracy: null,
      fastestCorrectMs: null,
      longestStreak: 0,
      roundsWon: 0,
      djRounds: 0,
    })
  })

  it('does not mutate its inputs', () => {
    const rounds = [
      round(2, 'x', [attempt('a', { title: 'correct' })], { a: 10 }),
      round(1, 'x', [], {}),
    ]
    const snapshot = JSON.stringify(rounds)
    computeGameResults({ gameNumber: 1, finishedAt: 0, players: players(['a', 10]), rounds })
    expect(JSON.stringify(rounds)).toBe(snapshot)
  })
})
