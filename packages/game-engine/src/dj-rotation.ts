/**
 * DJ rotation (docs/GAME_STATE_MACHINE.md §6). Pure functions.
 *
 * Candidates are connected players. The current DJ is chosen again only if they are the only
 * candidate.
 */
import type { CriterionId, CriterionVerdict, DjRotationRule, Rng } from '@firstbeat/shared'
import { pickRandom } from '@firstbeat/shared'

export interface RotationPlayer {
  id: string
  seat: number
  connected: boolean
}

export interface RotationAttempt {
  playerId: string
  /** Server time the buzz was accepted. */
  acceptedAt: number
  verdicts: Partial<Record<CriterionId, CriterionVerdict>>
}

export interface RotationInput {
  rule: DjRotationRule
  currentDjId: string | null
  /** Seat of the current DJ (kept even if the DJ already left the room). */
  currentDjSeat: number
  players: readonly RotationPlayer[]
  /** Resolved attempts of the round in buzz order. */
  attempts: readonly RotationAttempt[]
  /** Net points per player this round. */
  roundPoints: Readonly<Record<string, number>>
  rng: Rng
}

/** Next connected player in seat order after `afterSeat` (wrapping), skipping `exclude`. */
export function roundRobinAfter(
  players: readonly RotationPlayer[],
  afterSeat: number,
  exclude: string | null,
): string | null {
  const pool = players.filter((p) => p.connected && p.id !== exclude).sort((a, b) => a.seat - b.seat)
  if (pool.length === 0) return null
  return (pool.find((p) => p.seat > afterSeat) ?? pool[0]!).id
}

function hasCorrect(attempt: RotationAttempt): boolean {
  return Object.values(attempt.verdicts).includes('correct')
}

/** Returns the next DJ, or null if nobody is connected. */
export function chooseNextDj(input: RotationInput): string | null {
  const connected = input.players.filter((p) => p.connected)
  const others = connected.filter((p) => p.id !== input.currentDjId)
  if (others.length === 0) return connected[0]?.id ?? null
  const fallback = () => roundRobinAfter(input.players, input.currentDjSeat, input.currentDjId)
  const isCandidate = (id: string) => others.some((p) => p.id === id)

  switch (input.rule) {
    case 'round_robin':
      return fallback()
    case 'random':
      return pickRandom(input.rng, [...others].sort((a, b) => a.seat - b.seat))?.id ?? null
    case 'first_correct': {
      const first = input.attempts.find((a) => hasCorrect(a) && isCandidate(a.playerId))
      return first ? first.playerId : fallback()
    }
    case 'winner_takes_dj': {
      const scorers = others.filter((p) => (input.roundPoints[p.id] ?? 0) > 0)
      if (scorers.length === 0) return fallback()
      const best = Math.max(...scorers.map((p) => input.roundPoints[p.id] ?? 0))
      const tied = scorers.filter((p) => (input.roundPoints[p.id] ?? 0) === best)
      const earliestCorrect = (id: string): number => {
        const times = input.attempts.filter((a) => a.playerId === id && hasCorrect(a)).map((a) => a.acceptedAt)
        return times.length > 0 ? Math.min(...times) : Number.POSITIVE_INFINITY
      }
      tied.sort((a, b) => earliestCorrect(a.id) - earliestCorrect(b.id) || a.seat - b.seat)
      return tied[0]!.id
    }
  }
}
