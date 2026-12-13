import type { AnswerKey } from '../src'

/** Test fixtures only — not catalog facts. */
export function key(partial: Partial<AnswerKey> & Pick<AnswerKey, 'title' | 'artists'>): AnswerKey {
  return { titleAliases: [], artistAliases: [], year: null, ...partial }
}

export const KEYS = {
  bohemian: key({ title: 'Bohemian Rhapsody', artists: ['Queen'], year: 1975 }),
  halo: key({
    title: 'Halo',
    artists: ['Beyoncé'],
    artistAliases: ['Beyoncé Knowles'],
    year: 2008,
  }),
  hello: key({ title: 'Hello', artists: ['Adele'], year: 2015 }),
  satisfaction: key({
    title: "(I Can't Get No) Satisfaction",
    artists: ['The Rolling Stones'],
    artistAliases: ['Rolling Stones'],
    year: 1965,
  }),
  dontStop: key({ title: "Don't Stop Me Now", artists: ['Queen'], year: 1978 }),
  umbrella: key({ title: 'Umbrella', artists: ['Rihanna', 'Jay-Z'], year: 2007 }),
  umbrellaSingleCredit: key({ title: 'Umbrella', artists: ['Rihanna feat. Jay-Z'], year: 2007 }),
  luftballons: key({
    title: '99 Luftballons',
    titleAliases: ['99 Red Balloons'],
    artists: ['Nena'],
    year: 1983,
  }),
  oldTownRoad: key({
    title: 'Old Town Road (Remix)',
    artists: ['Lil Nas X', 'Billy Ray Cyrus'],
    year: 2019,
  }),
  pohjaTallinn: key({ title: 'Meil on aega veel', artists: ['Põhja-Tallinn'], year: 2016 }),
  tanelPadar: key({ title: 'Kuulsuse narr', artists: ['Tanel Padar & The Sun'], year: 2005 }),
  smilers: key({ title: 'Käime katuseid mööda', artists: ['Smilers'], year: 2005 }),
  ottLepland: key({ title: 'Kuula', artists: ['Ott Lepland'], year: 2012 }),
  laura: key({ title: 'Moonwalk', artists: ['Laura (Laura Põldvere)'], year: 2005 }),
  simonGarfunkel: key({ title: 'The Boxer', artists: ['Simon & Garfunkel'], year: 1969 }),
  ewf: key({ title: 'September', artists: ['Earth, Wind & Fire'], year: 1978 }),
  gnr: key({ title: "Sweet Child O' Mine", artists: ["Guns N' Roses"], year: 1987 }),
  acdc: key({ title: 'Highway to Hell', artists: ['AC/DC'], year: 1979 }),
  aha: key({ title: 'Take On Me', artists: ['A-ha'], year: 1984 }),
  rem: key({ title: 'Losing My Religion', artists: ['R.E.M.'], year: 1991 }),
  pink: key({ title: 'So What', artists: ['P!nk'], artistAliases: ['Pink'], year: 2008 }),
  jayz: key({ title: 'Empire State of Mind', artists: ['Jay-Z', 'Alicia Keys'], year: 2009 }),
  beatles: key({ title: 'Yesterday', artists: ['The Beatles'], year: 1965 }),
  prince: key({ title: '1999', artists: ['Prince'], year: 1982 }),
  summer69: key({ title: "Summer of '69", artists: ['Bryan Adams'], year: 1984 }),
  subtitle: key({
    title: 'Kõik on hästi - Everything Is Fine',
    artists: ['Test Artist'],
    year: null,
  }),
  noYear: key({ title: 'Unknown Year Song', artists: ['Somebody'], year: null }),
} satisfies Record<string, AnswerKey>
