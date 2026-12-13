/**
 * Answer Engine implementation. Pure functions; see README.md for the matching rules and thresholds.
 */
import type { AnswerInput, CriterionId } from '@firstbeat/shared'
import type { AnswerKey, CriterionEvaluation } from './index'
import { matchArtist, matchTitle } from './match'
import { matchYear } from './year'

export { normalizeText } from './normalize'
export { matchTitle, matchArtist } from './match'
export { matchYear } from './year'

/** Blank = nothing but whitespace and invisible format characters (e.g. zero-width spaces). */
function isBlank(value: string): boolean {
  return value.replace(/[\s\p{Cf}]/gu, '') === ''
}

function expectedValue(criterion: CriterionId, key: AnswerKey): string {
  switch (criterion) {
    case 'title':
      return key.title
    case 'artist':
      return key.artists.join(', ')
    case 'year':
      return key.year === null ? '' : String(key.year)
  }
}

/**
 * Evaluates only the listed criteria (duplicates ignored). A missing or blank field is
 * `attempted: false` / `'not_attempted'`. Text criteria may be 'close'; year is never 'close'.
 */
export function evaluateAnswer(
  answer: AnswerInput,
  key: AnswerKey,
  options: { criteria: CriterionId[]; yearTolerance: number },
): Partial<Record<CriterionId, CriterionEvaluation>> {
  const result: Partial<Record<CriterionId, CriterionEvaluation>> = {}
  for (const criterion of new Set(options.criteria)) {
    const raw = answer[criterion]
    const submitted = typeof raw === 'string' ? raw.trim() : ''
    const expected = expectedValue(criterion, key)
    if (isBlank(submitted)) {
      result[criterion] = {
        criterion,
        attempted: false,
        verdict: 'not_attempted',
        similarity: 0,
        expected,
        submitted: '',
      }
      continue
    }
    let verdict: CriterionEvaluation['verdict']
    let similarity: number
    if (criterion === 'year') {
      verdict = matchYear(submitted, key.year, options.yearTolerance).verdict
      similarity = verdict === 'correct' ? 1 : 0
    } else {
      const match = criterion === 'title' ? matchTitle(submitted, key) : matchArtist(submitted, key)
      verdict = match.verdict
      similarity = match.similarity
    }
    result[criterion] = { criterion, attempted: true, verdict, similarity, expected, submitted }
  }
  return result
}
