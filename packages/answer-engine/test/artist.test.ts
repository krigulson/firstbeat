import { describe, expect, it } from 'vitest'
import { matchArtist, type AnswerKey, type MatchVerdict } from '../src'
import { KEYS, key } from './fixtures'

type Case = [input: string, key: keyof typeof KEYS, verdict: MatchVerdict]

function check(cases: Case[]) {
  it.each(cases)('%j vs %s → %s', (input, k, verdict) => {
    expect(matchArtist(input, KEYS[k]).verdict).toBe(verdict)
  })
}

describe('matchArtist — single artist', () => {
  check([
    ['Queen', 'bohemian', 'correct'],
    ['queen', 'bohemian', 'correct'],
    ['QUEEN!', 'bohemian', 'correct'],
    ['The Queen', 'bohemian', 'correct'],
    ['Quen', 'bohemian', 'correct'], // one typo from five letters on
    ['Queens', 'bohemian', 'correct'],
    ['Qeen', 'bohemian', 'correct'],
    ['Qn', 'bohemian', 'incorrect'],
    ['Madonna', 'bohemian', 'incorrect'],
    ['Beyonce', 'halo', 'correct'],
    ['Beyoncé', 'halo', 'correct'],
    ['Beyonse', 'halo', 'correct'],
    ['beyonce knowles', 'halo', 'correct'],
    ['Beyonce Knowels', 'halo', 'correct'],
    ['Adele', 'hello', 'correct'],
    ['Adel', 'hello', 'correct'],
    ['Beatles', 'beatles', 'correct'],
    ['the beatles', 'beatles', 'correct'],
    ['Beatels', 'beatles', 'correct'],
    ['Rolling Stones', 'satisfaction', 'correct'],
    ['The Rolling Stones', 'satisfaction', 'correct'],
    ['Stones', 'satisfaction', 'incorrect'],
  ])
})

describe('matchArtist — punctuation-heavy names', () => {
  check([
    ['AC/DC', 'acdc', 'correct'],
    ['ACDC', 'acdc', 'correct'],
    ['AC DC', 'acdc', 'correct'],
    ['AC-DC', 'acdc', 'correct'],
    ['A-ha', 'aha', 'correct'],
    ['Aha', 'aha', 'correct'],
    ['a ha', 'aha', 'correct'],
    ['R.E.M.', 'rem', 'correct'],
    ['REM', 'rem', 'correct'],
    ['R E M', 'rem', 'correct'],
    ['P!nk', 'pink', 'correct'],
    ['Pink', 'pink', 'correct'],
    ["Guns N' Roses", 'gnr', 'correct'],
    ['Guns n Roses', 'gnr', 'correct'],
    ['Guns and Roses', 'gnr', 'correct'],
    ['Guns & Roses', 'gnr', 'correct'],
    ['Earth, Wind & Fire', 'ewf', 'correct'],
    ['Earth Wind and Fire', 'ewf', 'correct'],
    ['Simon & Garfunkel', 'simonGarfunkel', 'correct'],
    ['Simon and Garfunkel', 'simonGarfunkel', 'correct'],
    ['Garfunkel & Simon', 'simonGarfunkel', 'correct'],
    ['Simon', 'simonGarfunkel', 'close'], // one member of a combined credit
    ['Garfunkel', 'simonGarfunkel', 'close'],
    ['Jay Z', 'jayz', 'correct'],
    ['JayZ', 'jayz', 'correct'],
    ['Jay-Z', 'jayz', 'correct'],
  ])
})

describe('matchArtist — featured artists', () => {
  check([
    ['Rihanna', 'umbrella', 'correct'],
    ['Rihana', 'umbrella', 'correct'],
    ['Rihanna feat. Jay-Z', 'umbrella', 'correct'],
    ['Rihanna ft Jay Z', 'umbrella', 'correct'],
    ['Rihanna featuring JAY-Z', 'umbrella', 'correct'],
    ['Rihanna (feat. Jay-Z)', 'umbrella', 'correct'],
    ['Rihanna & Jay-Z', 'umbrella', 'correct'],
    ['Rihanna, Jay-Z', 'umbrella', 'correct'],
    ['Rihanna Jay-Z', 'umbrella', 'correct'],
    ['Jay-Z and Rihanna', 'umbrella', 'correct'],
    ['Jay-Z ja Rihanna', 'umbrella', 'correct'],
    ['Rihanna x Jay-Z', 'umbrella', 'correct'],
    ['Rihanna with Jay-Z', 'umbrella', 'correct'],
    ['Rihana feat. Jay Z', 'umbrella', 'correct'],
    ['Jay-Z', 'umbrella', 'close'], // featured alone: close at best
    ['JAY Z', 'umbrella', 'close'],
    ['Jay-Zee', 'umbrella', 'incorrect'],
    ['Rihanna feat. Eminem', 'umbrella', 'close'], // primary + an unknown name
    ['Rihanna (feat. Eminem)', 'umbrella', 'close'],
    ['Rihanna, Beyonce, Adele', 'umbrella', 'close'], // hedging is never auto-accepted
    ['Eminem', 'umbrella', 'incorrect'],
    ['Eminem feat. Jay-Z', 'umbrella', 'incorrect'],
    ['Rihanna', 'umbrellaSingleCredit', 'correct'],
    ['Rihanna feat. Jay-Z', 'umbrellaSingleCredit', 'correct'],
    ['Jay-Z & Rihanna', 'umbrellaSingleCredit', 'correct'],
    ['Jay-Z', 'umbrellaSingleCredit', 'close'],
    ['Lil Nas X', 'oldTownRoad', 'correct'],
    ['Lil Nas X feat. Billy Ray Cyrus', 'oldTownRoad', 'correct'],
    ['lil nas x and billy ray cyrus', 'oldTownRoad', 'correct'],
    ['Billy Ray Cyrus & Lil Nas X', 'oldTownRoad', 'correct'],
    ['Billy Ray Cyrus', 'oldTownRoad', 'close'],
    ['Lil Nas', 'oldTownRoad', 'correct'], // one missing character in seven
    ['Billy Ray', 'oldTownRoad', 'incorrect'],
    ['Jay-Z & Alicia Keys', 'jayz', 'correct'],
    ['Alicia Keys', 'jayz', 'close'],
  ])
})

describe('matchArtist — Estonian names', () => {
  check([
    ['Põhja-Tallinn', 'pohjaTallinn', 'correct'],
    ['Pohja-Tallinn', 'pohjaTallinn', 'correct'],
    ['Põhja Tallinn', 'pohjaTallinn', 'correct'],
    ['PohjaTallinn', 'pohjaTallinn', 'correct'],
    ['pohja tallin', 'pohjaTallinn', 'correct'],
    ['Tallinn', 'pohjaTallinn', 'incorrect'],
    ['Tanel Padar & The Sun', 'tanelPadar', 'correct'],
    ['Tanel Padar ja The Sun', 'tanelPadar', 'correct'],
    ['tanel padar and the sun', 'tanelPadar', 'correct'],
    ['Tanel Padar + The Sun', 'tanelPadar', 'correct'],
    ['Tanel Padar & Sun', 'tanelPadar', 'correct'], // three letters missing in 19
    ['Tanel Padar', 'tanelPadar', 'close'], // band member alone
    ['The Sun', 'tanelPadar', 'incorrect'],
    ['Smilers', 'smilers', 'correct'],
    ['The Smilers', 'smilers', 'correct'],
    ['smiler', 'smilers', 'correct'],
    ['Smilers ja Ott Lepland', 'smilers', 'close'],
    ['Ott Lepland', 'ottLepland', 'correct'],
    ['Ott Leppland', 'ottLepland', 'correct'],
    ['Lepland Ott', 'ottLepland', 'correct'],
    ['Lepland', 'ottLepland', 'close'],
    ['Ott', 'ottLepland', 'incorrect'],
    ['Laura', 'laura', 'correct'],
    ['Laura Põldvere', 'laura', 'correct'],
    ['Laura Poldvere', 'laura', 'correct'],
    ['Laura (Laura Põldvere)', 'laura', 'correct'],
    ['Lara', 'laura', 'correct'],
    ['Põldvere', 'laura', 'incorrect'],
  ])
})

describe('matchArtist — adversarial input', () => {
  check([
    ['', 'bohemian', 'incorrect'],
    ['   ', 'bohemian', 'incorrect'],
    ['&&&', 'bohemian', 'incorrect'],
    ['feat.', 'bohemian', 'incorrect'],
    ['and and and', 'umbrella', 'incorrect'],
    ['🎤', 'bohemian', 'incorrect'],
    ['Queen 👑', 'bohemian', 'correct'],
    ['Queen Madonna', 'bohemian', 'incorrect'],
    ['Queen and Madonna', 'bohemian', 'close'],
    ['q'.repeat(120), 'bohemian', 'incorrect'],
    [`Queen ${'and Queen '.repeat(12)}`.trim(), 'bohemian', 'correct'],
    // dangling separators are ignored
    ['Rihanna &', 'umbrella', 'correct'],
    ['Rihanna feat.', 'umbrella', 'correct'],
    ['feat. Jay-Z', 'umbrella', 'close'],
    ['& Eminem', 'umbrella', 'incorrect'],
    ['Lil Nas X &', 'oldTownRoad', 'correct'],
  ])

  it('handles an empty artist list without throwing', () => {
    const empty: AnswerKey = key({ title: 'x', artists: [] })
    expect(matchArtist('Queen', empty).verdict).toBe('incorrect')
  })

  it('handles huge inputs quickly', () => {
    const started = Date.now()
    expect(matchArtist('rihanna and jay z '.repeat(3000), KEYS.umbrella).verdict).toBe('incorrect')
    expect(Date.now() - started).toBeLessThan(1000)
  })
})

describe('matchArtist — result shape', () => {
  it('reports the matched variant', () => {
    expect(matchArtist('rihanna feat jay z', KEYS.umbrella).matchedVariant).toBe('Rihanna')
    expect(matchArtist('Laura Poldvere', KEYS.laura).matchedVariant).toBe('Laura Põldvere')
    expect(matchArtist('Jay-Z', KEYS.umbrella).matchedVariant).toBe('Jay-Z')
    expect(matchArtist('Pink', KEYS.pink).matchedVariant).toBe('Pink')
    expect(matchArtist('Eminem', KEYS.umbrella).matchedVariant).toBeNull()
  })

  it('keeps featuring words in the normalized input', () => {
    expect(matchArtist(' Rihanna (feat. Jay-Z) ', KEYS.umbrella).normalizedInput).toBe(
      'rihanna feat jay z',
    )
  })

  it('reports a lower similarity for partially wrong credits', () => {
    const exact = matchArtist('Rihanna feat. Jay-Z', KEYS.umbrella)
    const partial = matchArtist('Rihanna feat. Eminem', KEYS.umbrella)
    expect(exact.similarity).toBe(1)
    expect(partial.similarity).toBeLessThan(1)
    expect(partial.similarity).toBeGreaterThan(0)
  })
})
