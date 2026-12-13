/**
 * Answer Engine — PUBLIC API CONTRACT (signatures fixed by the Lead; Agent A1 implements).
 * Pure functions, no dependencies on game state.
 */
import type { CriterionId } from '@firstbeat/shared'

/** 'close' = ambiguous: rejected in 'automatic' mode, sent to the DJ in 'dj_review' mode. */
export type MatchVerdict = 'correct' | 'close' | 'incorrect'

export interface TextMatch {
  verdict: MatchVerdict
  /** 0–1 similarity against the best-matching accepted variant. */
  similarity: number
  normalizedInput: string
  /** The accepted variant (canonical or alias) that matched best, or null. */
  matchedVariant: string | null
}

export interface AnswerKey {
  title: string
  titleAliases: string[]
  artists: string[]
  artistAliases: string[]
  year: number | null
}

export interface CriterionEvaluation {
  criterion: CriterionId
  attempted: boolean
  verdict: MatchVerdict | 'not_attempted'
  similarity: number
  /** Human-readable expected value (for DJ review UI). */
  expected: string
  /** The trimmed submitted value. */
  submitted: string
}

export { normalizeText, matchTitle, matchArtist, matchYear, evaluateAnswer } from './engine'
