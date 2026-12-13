/**
 * Scoring Engine — PUBLIC API CONTRACT (signatures fixed by the Lead; Agent A1 implements).
 * Pure functions.
 */
import type { CriterionId, CriterionStatus, CriterionVerdict, RoomSettings } from '@firstbeat/shared'

export interface AwardInput {
  /** Current criteria state of the round BEFORE this attempt. */
  criteria: Array<{ id: CriterionId; points: number; status: CriterionStatus }>
  /** Final verdicts for this attempt (after any DJ review). */
  verdicts: Partial<Record<CriterionId, CriterionVerdict>>
  settings: Pick<RoomSettings, 'wrongAnswerPenalty' | 'speedBonus' | 'clipDurationSec'>
  /** ms from buzzer opening (first window of the round) to the accepted buzz. */
  reactionMs: number
  /** Speed bonus only applies to the first buzz of the round (not steals). */
  isFirstBuzzOfRound: boolean
}

export interface AwardResult {
  /** Criteria newly awarded by this attempt (only those still 'open' and judged correct). */
  awarded: CriterionId[]
  criterionPoints: number
  speedBonus: number
  /** Positive number to subtract (0 if none). */
  penalty: number
  /** criterionPoints + speedBonus - penalty */
  total: number
}

export interface RoundRecord {
  roundNumber: number
  djId: string
  attempts: Array<{
    playerId: string
    reactionMs: number
    isFirstBuzz: boolean
    verdicts: Partial<Record<CriterionId, CriterionVerdict>>
    points: number
  }>
  /** Net points per player this round. */
  roundPoints: Record<string, number>
}

export { computeAward, applyScoreDelta, rankScores, computeGameResults } from './scoring'
