import { describe, expect, it } from 'vitest'
import { matchTitle, type AnswerKey, type MatchVerdict } from '../src'
import { KEYS } from './fixtures'

type Case = [input: string, key: keyof typeof KEYS, verdict: MatchVerdict]

function check(cases: Case[]) {
  it.each(cases)('%j vs %s → %s', (input, k, verdict) => {
    expect(matchTitle(input, KEYS[k]).verdict).toBe(verdict)
  })
}

describe('matchTitle — exact after normalization', () => {
  check([
    ['Bohemian Rhapsody', 'bohemian', 'correct'],
    ['bohemian rhapsody', 'bohemian', 'correct'],
    ['BOHEMIAN RHAPSODY', 'bohemian', 'correct'],
    ['  Bohemian    Rhapsody  ', 'bohemian', 'correct'],
    ['Bohemian-Rhapsody', 'bohemian', 'correct'],
    ['BohemianRhapsody', 'bohemian', 'correct'],
    ['Bohemian Rhapsody!!!', 'bohemian', 'correct'],
    ['Bohemian Rhapsody 🎸', 'bohemian', 'correct'],
    ['dont stop me now', 'dontStop', 'correct'],
    ['Don’t Stop Me Now', 'dontStop', 'correct'],
    ['DON´T STOP ME NOW', 'dontStop', 'correct'],
    ['Halo', 'halo', 'correct'],
    ['halo.', 'halo', 'correct'],
    ['1999', 'prince', 'correct'],
    ['Summer of 69', 'summer69', 'correct'],
    ["Summer of '69", 'summer69', 'correct'],
  ])
})

describe('matchTitle — version info is ignored', () => {
  check([
    ['Bohemian Rhapsody (Remastered 2011)', 'bohemian', 'correct'],
    ['Bohemian Rhapsody - 2011 Remaster', 'bohemian', 'correct'],
    ['Bohemian Rhapsody [Live]', 'bohemian', 'correct'],
    ['Halo (Live)', 'halo', 'correct'],
    ['Umbrella - Radio Edit', 'umbrella', 'correct'],
    ['Umbrella (feat. Jay-Z)', 'umbrella', 'correct'],
    ['Umbrella feat. Jay-Z', 'umbrella', 'correct'],
    ['Umbrella ft Jay Z', 'umbrella', 'correct'],
    ['Old Town Road', 'oldTownRoad', 'correct'],
    ['Old Town Road (Remix)', 'oldTownRoad', 'correct'],
    ['Old Town Road (feat. Billy Ray Cyrus) [Remix]', 'oldTownRoad', 'correct'],
  ])
})

describe('matchTitle — alternate titles and aliases', () => {
  check([
    ['Satisfaction', 'satisfaction', 'correct'],
    ["(I Can't Get No) Satisfaction", 'satisfaction', 'correct'],
    ["I Can't Get No Satisfaction", 'satisfaction', 'correct'],
    ['i cant get no satisfaction', 'satisfaction', 'correct'],
    ['Satisfacton', 'satisfaction', 'correct'],
    ['Get No', 'satisfaction', 'incorrect'],
    ["I Can't Get No", 'satisfaction', 'incorrect'],
    ['99 Luftballons', 'luftballons', 'correct'],
    ['99 Red Balloons', 'luftballons', 'correct'],
    ['Ninety-Nine Red Balloons', 'luftballons', 'incorrect'],
    ['Kõik on hästi', 'subtitle', 'correct'],
    ['Kõik on hästi - Everything Is Fine', 'subtitle', 'correct'],
    ['Koik on hasti', 'subtitle', 'correct'],
  ])

  it('reports the variant that matched', () => {
    expect(matchTitle('99 red balloons', KEYS.luftballons).matchedVariant).toBe('99 Red Balloons')
    expect(matchTitle('satisfaction', KEYS.satisfaction).matchedVariant).toBe('Satisfaction')
    expect(matchTitle('Bohemian Rapsody', KEYS.bohemian).matchedVariant).toBe('Bohemian Rhapsody')
    expect(matchTitle('Radio Ga Ga', KEYS.bohemian).matchedVariant).toBeNull()
  })
})

describe('matchTitle — Estonian titles', () => {
  check([
    ['Käime katuseid mööda', 'smilers', 'correct'],
    ['kaime katuseid mooda', 'smilers', 'correct'],
    ['KÄIME KATUSEID MÖÖDA', 'smilers', 'correct'],
    ['Kaime katuseid moda', 'smilers', 'correct'],
    ['Käime katuseid', 'smilers', 'close'],
    ['Meil on aega veel', 'pohjaTallinn', 'correct'],
    ['meil on aega', 'pohjaTallinn', 'close'],
    ['Kuula', 'ottLepland', 'correct'],
    ['Kuulа', 'ottLepland', 'correct'], // Cyrillic "а" — one substitution in five letters
    ['Kuulsuse narr', 'tanelPadar', 'correct'],
    ['Kuulsuse nar', 'tanelPadar', 'correct'],
  ])
})

describe('matchTitle — typos (longer strings)', () => {
  check([
    ['Bohemian Rapsody', 'bohemian', 'correct'],
    ['Bohemain Rhapsody', 'bohemian', 'correct'], // transposition
    ['Bohemian Rhapsdy', 'bohemian', 'correct'],
    ['Bohemina Rapsody', 'bohemian', 'correct'], // 2 edits in 16 chars
    ['Bohmian Rapsdy', 'bohemian', 'correct'], // 3 edits in 16 chars
    ['Dont Stop Me Nw', 'dontStop', 'correct'],
    ['Losing My Relijion', 'rem', 'correct'],
    ['Umbrela', 'umbrella', 'correct'],
    ['Highway to Hel', 'acdc', 'correct'],
  ])
})

describe('matchTitle — short strings must match exactly', () => {
  check([
    ['Hello', 'halo', 'incorrect'],
    ['Hallo', 'halo', 'correct'], // one typo from five letters on
    ['Hal', 'halo', 'close'],
    ['Hola', 'halo', 'incorrect'],
    ['Halo', 'hello', 'incorrect'],
    ['Helo', 'hello', 'correct'],
    ['Hellow', 'hello', 'correct'],
    ['1998', 'prince', 'incorrect'],
    ['Kula', 'ottLepland', 'correct'],
    ['Kuul', 'ottLepland', 'correct'],
  ])

  it('never accepts a different short word, whatever the similarity', () => {
    for (const input of ['Halp', 'Hal0', 'Hola', 'Ahlo', 'Hlao']) {
      expect(matchTitle(input, KEYS.halo).verdict).not.toBe('correct')
    }
  })
})

describe('matchTitle — numbers must agree for a correct verdict', () => {
  check([
    ['98 Luftballons', 'luftballons', 'close'],
    ['Luftballons', 'luftballons', 'close'],
    ['99 Luftbalons', 'luftballons', 'correct'],
    ['Summer of 68', 'summer69', 'close'],
    ['Bohemian Rhapsody 2', 'bohemian', 'close'],
  ])
})

describe('matchTitle — clearly wrong and adversarial input', () => {
  check([
    ['Radio Ga Ga', 'bohemian', 'incorrect'], // different song, same artist
    ['Another One Bites the Dust', 'dontStop', 'incorrect'],
    ['Crazy in Love', 'halo', 'incorrect'],
    ['Let It Be', 'beatles', 'incorrect'],
    ['Bohemian', 'bohemian', 'incorrect'],
    ['Rhapsody', 'bohemian', 'incorrect'],
    ['Queen', 'bohemian', 'incorrect'],
    ['Halo Hello Hallo', 'halo', 'incorrect'], // hedging
    ['Bohemian Rhapsody Bohemian Rhapsody', 'bohemian', 'incorrect'],
    ['Bohemian Rhapsody by Queen', 'bohemian', 'incorrect'],
    ['Bohemian Rhapsody Queen', 'bohemian', 'close'],
    ['', 'bohemian', 'incorrect'],
    ['   ', 'bohemian', 'incorrect'],
    ['!!!???', 'bohemian', 'incorrect'],
    ['🎵🎶🎸', 'bohemian', 'incorrect'],
    ['<script>alert(1)</script>', 'bohemian', 'incorrect'],
    ["'; DROP TABLE tracks; --", 'bohemian', 'incorrect'],
    ['Богемская рапсодия', 'bohemian', 'incorrect'],
    ['a'.repeat(120), 'bohemian', 'incorrect'],
    [`Bohemian Rhapsody ${'x'.repeat(102)}`, 'bohemian', 'incorrect'],
    ['Bohemian Rhapsody '.repeat(6).trim(), 'bohemian', 'incorrect'],
  ])

  it('handles huge inputs quickly', () => {
    const started = Date.now()
    const result = matchTitle('bohemian rhapsody '.repeat(5000), KEYS.bohemian)
    expect(result.verdict).toBe('incorrect')
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('returns a well-formed result for empty input', () => {
    expect(matchTitle('', KEYS.bohemian)).toEqual({
      verdict: 'incorrect',
      similarity: 0,
      normalizedInput: '',
      matchedVariant: null,
    })
  })

  it('does not match anything against an empty key', () => {
    const empty: AnswerKey = {
      title: '',
      titleAliases: [' '],
      artists: [],
      artistAliases: [],
      year: null,
    }
    expect(matchTitle('anything', empty).verdict).toBe('incorrect')
  })
})

describe('matchTitle — result shape', () => {
  it('reports similarity and normalized input', () => {
    const exact = matchTitle('  Bohemian Rhapsody (Live) ', KEYS.bohemian)
    expect(exact).toEqual({
      verdict: 'correct',
      similarity: 1,
      normalizedInput: 'bohemian rhapsody',
      matchedVariant: 'Bohemian Rhapsody',
    })
    const typo = matchTitle('Bohemian Rapsody', KEYS.bohemian)
    expect(typo.similarity).toBeGreaterThan(0.9)
    expect(typo.similarity).toBeLessThan(1)
    const wrong = matchTitle('Radio Ga Ga', KEYS.bohemian)
    expect(wrong.similarity).toBeGreaterThanOrEqual(0)
    expect(wrong.similarity).toBeLessThan(0.7)
  })
})
