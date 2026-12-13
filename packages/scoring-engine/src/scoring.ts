/**
 * Scoring Engine implementation. Pure functions; see README.md for the rules.
 */
import type { CriterionId, CriterionVerdict, GameResults, PlayerGameStats } from '@firstbeat/shared'
import type { AwardInput, AwardResult, RoundRecord } from './index'

/**
 * Awards the attempt's correct criteria that are still 'open' (never twice), plus the optional speed
 * bonus (first buzz of the round only, and only if something was awarded), minus the optional wrong
 * answer penalty (≥ 1 attempted criterion, none correct). Only verdicts for criteria that are 'open'
 * count — verdicts for awarded/closed/unknown criteria are ignored entirely.
 */
export function computeAward(input: AwardInput): AwardResult {
  const { criteria, verdicts, settings, reactionMs, isFirstBuzzOfRound } = input
  const seen = new Set<CriterionId>()
  const awarded: CriterionId[] = []
  let criterionPoints = 0
  let attempted = 0
  let correct = 0
  for (const criterion of criteria) {
    if (criterion.status !== 'open' || seen.has(criterion.id)) continue
    seen.add(criterion.id)
    const verdict = verdicts[criterion.id]
    if (verdict === 'correct' || verdict === 'incorrect') attempted++
    if (verdict !== 'correct') continue
    correct++
    awarded.push(criterion.id)
    criterionPoints += sanitizePoints(criterion.points)
  }

  const speedBonus =
    settings.speedBonus.enabled && isFirstBuzzOfRound && awarded.length > 0
      ? computeSpeedBonus(settings.speedBonus.maxPoints, reactionMs, settings.clipDurationSec)
      : 0
  const penalty =
    settings.wrongAnswerPenalty > 0 && attempted > 0 && correct === 0
      ? sanitizePoints(settings.wrongAnswerPenalty)
      : 0
  return {
    awarded,
    criterionPoints,
    speedBonus,
    penalty,
    total: criterionPoints + speedBonus - penalty,
  }
}

function sanitizePoints(points: number): number {
  return Number.isFinite(points) ? Math.max(0, points) : 0
}

/**
 * `ceil(maxPoints × max(0, 1 − reactionMs / clipMs))`, computed as one division so that exact
 * fractions are not pushed up by floating-point noise (e.g. 5 × 0.8 must give 4, not 5).
 * Negative reaction times count as 0 (bonus = maxPoints); a reaction at or after the end of the
 * clip gives 0.
 */
function computeSpeedBonus(maxPoints: number, reactionMs: number, clipDurationSec: number): number {
  const clipMs = clipDurationSec * 1000
  if (!Number.isFinite(clipMs) || clipMs <= 0 || !Number.isFinite(reactionMs)) return 0
  const max = sanitizePoints(maxPoints)
  const remainingMs = clipMs - Math.max(0, reactionMs)
  if (remainingMs <= 0) return 0
  return Math.ceil((max * remainingMs) / clipMs)
}

/** Scores never drop below zero. */
export function applyScoreDelta(current: number, delta: number): number {
  const next = current + delta
  if (!Number.isFinite(next)) return Number.isFinite(current) ? Math.max(0, current) : 0
  return Math.max(0, next)
}

/** Standard competition ranking (1,1,3). Ties ordered by seat for display stability. */
export function rankScores(
  scores: Array<{ playerId: string; score: number; seat: number }>,
): Array<{ playerId: string; rank: number; score: number }> {
  const sorted = [...scores].sort((a, b) => b.score - a.score || a.seat - b.seat)
  const ranked: Array<{ playerId: string; rank: number; score: number }> = []
  sorted.forEach((entry, index) => {
    const previous = ranked[index - 1]
    const rank =
      previous !== undefined && previous.score === entry.score ? previous.rank : index + 1
    ranked.push({ playerId: entry.playerId, rank, score: entry.score })
  })
  return ranked
}

interface MutableStats {
  correct: number
  attempted: number
  fastestCorrectMs: number | null
  longestStreak: number
  currentStreak: number
  roundsWon: number
  djRounds: number
}

interface MergedRound {
  roundNumber: number
  djIds: Set<string>
  attempts: RoundRecord['attempts']
  roundPoints: Record<string, number>
}

/**
 * Builds GameResults (GAME_STATE_MACHINE §10). Stats and ranking cover exactly `players` (players with
 * no activity get zeroed stats); `stats` is ordered like `ranking`. Records sharing a roundNumber are
 * merged. Streaks count consecutive round numbers with ≥ 1 correct criterion; any round without one
 * (including the player's DJ rounds) or a gap in round numbers ends the streak.
 */
export function computeGameResults(params: {
  gameNumber: number
  finishedAt: number
  players: Array<{ id: string; score: number; seat: number }>
  rounds: RoundRecord[]
}): GameResults {
  const { gameNumber, finishedAt, players, rounds } = params
  const ranking = rankScores(players.map((p) => ({ playerId: p.id, score: p.score, seat: p.seat })))
  const stats = new Map<string, MutableStats>()
  for (const player of players) {
    stats.set(player.id, {
      correct: 0,
      attempted: 0,
      fastestCorrectMs: null,
      longestStreak: 0,
      currentStreak: 0,
      roundsWon: 0,
      djRounds: 0,
    })
  }

  const merged = mergeRounds(rounds)
  let previousRoundNumber: number | null = null
  for (const round of merged) {
    const consecutive =
      previousRoundNumber !== null && round.roundNumber === previousRoundNumber + 1
    previousRoundNumber = round.roundNumber
    const scoredThisRound = new Set<string>()

    for (const attempt of round.attempts) {
      const s = stats.get(attempt.playerId)
      if (!s) continue
      const { correct, attempted } = countVerdicts(attempt.verdicts)
      s.correct += correct
      s.attempted += attempted
      if (correct > 0) {
        scoredThisRound.add(attempt.playerId)
        if (Number.isFinite(attempt.reactionMs) && attempt.reactionMs >= 0) {
          s.fastestCorrectMs =
            s.fastestCorrectMs === null
              ? attempt.reactionMs
              : Math.min(s.fastestCorrectMs, attempt.reactionMs)
        }
      }
    }

    for (const [playerId, s] of stats) {
      if (round.djIds.has(playerId)) s.djRounds++
      if (scoredThisRound.has(playerId)) {
        s.currentStreak = consecutive ? s.currentStreak + 1 : 1
        s.longestStreak = Math.max(s.longestStreak, s.currentStreak)
      } else {
        s.currentStreak = 0
      }
    }

    for (const winner of roundWinners(round.roundPoints)) {
      const s = stats.get(winner)
      if (s) s.roundsWon++
    }
  }

  const playerStats: PlayerGameStats[] = ranking.map(({ playerId, score }) => {
    const s = stats.get(playerId)
    return {
      playerId,
      score,
      correctAnswers: s?.correct ?? 0,
      attempts: s?.attempted ?? 0,
      accuracy: s && s.attempted > 0 ? s.correct / s.attempted : null,
      fastestCorrectMs: s?.fastestCorrectMs ?? null,
      longestStreak: s?.longestStreak ?? 0,
      roundsWon: s?.roundsWon ?? 0,
      djRounds: s?.djRounds ?? 0,
    }
  })

  return {
    gameNumber,
    finishedAt,
    roundsPlayed: merged.length,
    ranking,
    stats: playerStats,
    highlights: computeHighlights(playerStats, players),
  }
}

function mergeRounds(rounds: readonly RoundRecord[]): MergedRound[] {
  const byNumber = new Map<number, MergedRound>()
  for (const round of rounds) {
    const existing = byNumber.get(round.roundNumber)
    if (existing) {
      existing.djIds.add(round.djId)
      existing.attempts = [...existing.attempts, ...round.attempts]
      for (const [playerId, points] of Object.entries(round.roundPoints)) {
        existing.roundPoints[playerId] = (existing.roundPoints[playerId] ?? 0) + points
      }
    } else {
      byNumber.set(round.roundNumber, {
        roundNumber: round.roundNumber,
        djIds: new Set([round.djId]),
        attempts: [...round.attempts],
        roundPoints: { ...round.roundPoints },
      })
    }
  }
  return [...byNumber.values()].sort((a, b) => a.roundNumber - b.roundNumber)
}

function countVerdicts(verdicts: Partial<Record<CriterionId, CriterionVerdict>>): {
  correct: number
  attempted: number
} {
  let correct = 0
  let attempted = 0
  for (const verdict of Object.values(verdicts)) {
    if (verdict === 'correct') correct++
    if (verdict === 'correct' || verdict === 'incorrect') attempted++
  }
  return { correct, attempted }
}

/** Players with the strictly highest positive round points; all tied players win. */
function roundWinners(roundPoints: Record<string, number>): string[] {
  let best = 0
  for (const points of Object.values(roundPoints)) {
    if (Number.isFinite(points) && points > best) best = points
  }
  if (best <= 0) return []
  return Object.entries(roundPoints)
    .filter(([, points]) => points === best)
    .map(([playerId]) => playerId)
}

/** Highlights: best value wins; ties → lower seat. Zero values (nothing achieved) → null. */
function computeHighlights(
  stats: readonly PlayerGameStats[],
  players: ReadonlyArray<{ id: string; seat: number }>,
): GameResults['highlights'] {
  const seatOf = new Map(players.map((p) => [p.id, p.seat]))
  const bySeat = [...stats].sort(
    (a, b) =>
      (seatOf.get(a.playerId) ?? Number.MAX_SAFE_INTEGER) -
      (seatOf.get(b.playerId) ?? Number.MAX_SAFE_INTEGER),
  )
  const pick = (value: (s: PlayerGameStats) => number | null, lowerIsBetter: boolean) => {
    let best: { playerId: string; value: number } | null = null
    for (const s of bySeat) {
      const v = value(s)
      if (v === null) continue
      if (best === null || (lowerIsBetter ? v < best.value : v > best.value)) {
        best = { playerId: s.playerId, value: v }
      }
    }
    return best
  }

  const fastest = pick((s) => s.fastestCorrectMs, true)
  const most = pick((s) => (s.correctAnswers > 0 ? s.correctAnswers : null), false)
  const streak = pick((s) => (s.longestStreak > 0 ? s.longestStreak : null), false)
  const accuracy = pick((s) => (s.accuracy !== null && s.accuracy > 0 ? s.accuracy : null), false)
  return {
    fastestCorrect: fastest && { playerId: fastest.playerId, ms: fastest.value },
    mostCorrect: most && { playerId: most.playerId, count: most.value },
    longestStreak: streak && { playerId: streak.playerId, length: streak.value },
    bestAccuracy: accuracy && { playerId: accuracy.playerId, accuracy: accuracy.value },
  }
}
