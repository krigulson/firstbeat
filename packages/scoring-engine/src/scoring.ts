// PLACEHOLDER — Agent A1 replaces with the real implementation.
import type { GameResults } from '@firstbeat/shared'
import type { AwardInput, AwardResult, RoundRecord } from './index'

export function computeAward(_input: AwardInput): AwardResult {
  throw new Error('NOT_IMPLEMENTED')
}
/** Scores never drop below zero. */
export function applyScoreDelta(_current: number, _delta: number): number {
  throw new Error('NOT_IMPLEMENTED')
}
/** Standard competition ranking (1,1,3). Ties ordered by seat for display stability. */
export function rankScores(
  _scores: Array<{ playerId: string; score: number; seat: number }>,
): Array<{ playerId: string; rank: number; score: number }> {
  throw new Error('NOT_IMPLEMENTED')
}
export function computeGameResults(_params: {
  gameNumber: number
  finishedAt: number
  players: Array<{ id: string; score: number; seat: number }>
  rounds: RoundRecord[]
}): GameResults {
  throw new Error('NOT_IMPLEMENTED')
}
