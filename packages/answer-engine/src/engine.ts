// PLACEHOLDER — Agent A1 replaces with the real implementation.
import type { AnswerInput, CriterionId } from '@firstbeat/shared'
import type { AnswerKey, CriterionEvaluation, TextMatch } from './index'

export function normalizeText(_input: string): string {
  throw new Error('NOT_IMPLEMENTED')
}
export function matchTitle(_input: string, _key: AnswerKey): TextMatch {
  throw new Error('NOT_IMPLEMENTED')
}
export function matchArtist(_input: string, _key: AnswerKey): TextMatch {
  throw new Error('NOT_IMPLEMENTED')
}
export function matchYear(
  _input: string,
  _year: number | null,
  _tolerance: number,
): { verdict: 'correct' | 'incorrect'; parsedYear: number | null; delta: number | null } {
  throw new Error('NOT_IMPLEMENTED')
}
export function evaluateAnswer(
  _answer: AnswerInput,
  _key: AnswerKey,
  _options: { criteria: CriterionId[]; yearTolerance: number },
): Partial<Record<CriterionId, CriterionEvaluation>> {
  throw new Error('NOT_IMPLEMENTED')
}
