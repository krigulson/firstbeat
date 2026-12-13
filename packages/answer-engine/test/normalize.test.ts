import { describe, expect, it } from 'vitest'
import { normalizeText } from '../src'
import { MAX_INPUT_CODE_POINTS, normalizeWith } from '../src/normalize'

describe('normalizeText', () => {
  it.each([
    // case & whitespace
    ['Bohemian Rhapsody', 'bohemian rhapsody'],
    ['BOHEMIAN RHAPSODY', 'bohemian rhapsody'],
    ['  multiple   spaces\tand\nnewlines  ', 'multiple spaces and newlines'],
    [' non breaking　spaces ', 'non breaking spaces'],
    // diacritics (Estonian and others)
    ['Põhja-Tallinn', 'pohja tallinn'],
    ['ÕÄÖÜ ŠŽ õäöü šž', 'oaou sz oaou sz'],
    ['Käime katuseid mööda', 'kaime katuseid mooda'],
    ['Laura Põldvere', 'laura poldvere'],
    ['Beyoncé', 'beyonce'],
    ['Mötley Crüe', 'motley crue'],
    ['Sigur Rós', 'sigur ros'],
    ['Björk', 'bjork'],
    ['Bjørk', 'bjork'],
    ['Straße', 'strasse'],
    ['Æon Œuvre', 'aeon oeuvre'],
    ['Łódź', 'lodz'],
    ['İstanbul', 'istanbul'],
    ['Ｆｕｌｌ ｗｉｄｔｈ', 'full width'],
    ['B̷o̷h̷e̷m̷i̷a̷n̷', 'bohemian'],
    // "and" forms
    ['Tanel Padar & The Sun', 'tanel padar and the sun'],
    ['Tanel Padar ja The Sun', 'tanel padar and the sun'],
    ['Tanel Padar + The Sun', 'tanel padar and the sun'],
    ['Simon&Garfunkel', 'simon and garfunkel'],
    ["Guns N' Roses", 'guns and roses'],
    ["Rock 'n' Roll", 'rock and roll'],
    // punctuation & apostrophes
    ["Don't Stop Me Now", 'dont stop me now'],
    ['Don’t Stop Me Now', 'dont stop me now'],
    ['Don´t Stop Me Now', 'dont stop me now'],
    ['R.E.M.', 'rem'],
    ['AC/DC', 'ac dc'],
    ['Jay-Z', 'jay z'],
    ['Oops!...I Did It Again', 'oops i did it again'],
    ['Hello, Goodbye', 'hello goodbye'],
    ['"Heroes"', 'heroes'],
    ['¿Quién será?', 'quien sera'],
    ['🎵 Halo 🎵', 'halo'],
    // leading articles
    ['The Beatles', 'beatles'],
    ['the  beatles', 'beatles'],
    ['A Day in the Life', 'day in the life'],
    ['A-ha', 'ha'],
    ['The The', 'the'],
    ['A', 'a'],
    ['The', 'the'],
    ['Another Brick in the Wall', 'another brick in the wall'],
    // version info
    ['Bohemian Rhapsody (Remastered 2011)', 'bohemian rhapsody'],
    ['Smells Like Teen Spirit [Live]', 'smells like teen spirit'],
    ['Umbrella - Radio Edit', 'umbrella'],
    ['Hey Jude - 2009 Remaster', 'hey jude'],
    ['Umbrella (feat. JAY-Z)', 'umbrella'],
    ['Umbrella (ft. Jay-Z)', 'umbrella'],
    ['Song (feat. X) [Live] - 2009 Remaster', 'song'],
    ['Satisfaction (2011)', 'satisfaction'],
    ['Song – Single Version', 'song'],
    ['Song — Live at Wembley', 'song'],
    ['Let It Go (From "Frozen")', 'let it go'],
    ['Põhja-Tallinn - Live', 'pohja tallinn'],
    ['Kuula (Eesti versioon)', 'kuula'],
    // not version info → kept
    ['(I Can’t Get No) Satisfaction', 'i cant get no satisfaction'],
    ['Leave (Get Out)', 'leave get out'],
    ['Kuula - Ott Lepland', 'kuula ott lepland'],
    ['Song (Live', 'song live'],
    ['(Live)', 'live'],
    ['[Remastered 2011]', 'remastered 2011'],
    // numbers kept
    ['1999', '1999'],
    ["Summer of '69", 'summer of 69'],
    ['99 Luftballons', '99 luftballons'],
    ['Blink-182', 'blink 182'],
    // degenerate
    ['', ''],
    ['   ', ''],
    ['!!!???', ''],
    ['🎸🎸🎸', ''],
    ['​​', ''],
  ])('%j → %j', (input, expected) => {
    expect(normalizeText(input)).toBe(expected)
  })

  it('is stable when applied to its own output', () => {
    for (const s of [
      'The Beatles',
      'Põhja-Tallinn',
      "Don't (Live)",
      'A-ha',
      'R.E.M.',
      'Tanel Padar & The Sun',
    ]) {
      const once = normalizeText(s)
      expect(normalizeText(once)).toBe(once)
    }
  })

  it('caps very long inputs', () => {
    const long = 'x'.repeat(MAX_INPUT_CODE_POINTS * 4)
    expect(normalizeText(long)).toHaveLength(MAX_INPUT_CODE_POINTS)
  })

  it('never throws on lone surrogates or control characters', () => {
    expect(() => normalizeText('\ud800abc\u0000\u0007')).not.toThrow()
    expect(normalizeText('\ud800abc\u0000')).toBe('abc')
  })

  it('can keep version info and leading articles when asked', () => {
    expect(normalizeWith('Rihanna (feat. Jay-Z)', { stripVersionInfo: false })).toBe(
      'rihanna feat jay z',
    )
    expect(normalizeWith('The Beatles', { stripLeadingArticle: false })).toBe('the beatles')
  })
})
