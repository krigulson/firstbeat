/**
 * Estonian songs, including Estonia's Eurovision entries.
 *
 * Year convention for Eurovision entries: the CONTEST year. Songs chosen at Estonia's national
 * finals (Eurolaul 1993–2008, Eesti Laul 2009–) were often published a few weeks before the final,
 * sometimes in the preceding December, so their year is marked `approximate` rather than claiming
 * a verified first-publication date.
 */
import type { Track } from '@firstbeat/shared'
import { song } from '../define'
import type { SongOptions } from '../define'

const NATIONAL_FINAL: SongOptions = { yearReliability: 'approximate' }
const ESC = ['estonian', 'eurovision'] as const

export const ESTONIAN_TRACKS: readonly Track[] = [
  // Eurovision entries (Kvalifikacija za Millstreet 1993, then the contest itself)
  song(
    'Muretut meelt ja südametuld',
    'Janika Sillamaa',
    1993,
    '3:00',
    ['pop', ...ESC],
    NATIONAL_FINAL,
  ),
  song('Nagu merelaine', 'Silvi Vrait', 1994, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song(
    'Kaelakee hääl',
    ['Maarja-Liis Ilus', 'Ivo Linna'],
    1996,
    '3:00',
    ['pop', ...ESC],
    NATIONAL_FINAL,
  ),
  song('Keelatud maa', 'Maarja-Liis Ilus', 1997, '3:00', ['pop', ...ESC], {
    ...NATIONAL_FINAL,
    artistAliases: ['Maarja'],
  }),
  song('Mere lapsed', 'Koit Toome', 1998, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song(
    'Diamond of Night',
    ['Evelin Samuel', 'Camille'],
    1999,
    '3:00',
    ['pop', ...ESC],
    NATIONAL_FINAL,
  ),
  song('Once in a Lifetime', 'Ines', 2000, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song(
    'Everybody',
    ['Tanel Padar', 'Dave Benton', '2XL'],
    2001,
    '3:00',
    ['pop', 'dance', ...ESC],
    NATIONAL_FINAL,
  ),
  song('Runaway', 'Sahlene', 2002, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Eighties Coming Back', 'Ruffus', 2003, '3:00', ['rock', ...ESC], NATIONAL_FINAL),
  song('Tii', 'Neiokõsõ', 2004, '3:00', [...ESC], NATIONAL_FINAL),
  song("Let's Get Loud", 'Suntribe', 2005, '3:00', ['pop', 'dance', ...ESC], NATIONAL_FINAL),
  song('Through My Window', 'Sandra Oxenryd', 2006, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Partners in Crime', 'Gerli Padar', 2007, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Leto svet', 'Kreisiraadio', 2008, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Rändajad', 'Urban Symphony', 2009, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Siren', 'Malcolm Lincoln', 2010, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song(
    'Rockefeller Street',
    'Getter Jaani',
    2011,
    '3:00',
    ['pop', 'dance', ...ESC],
    NATIONAL_FINAL,
  ),
  song('Kuula', 'Ott Lepland', 2012, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Et uus saaks alguse', 'Birgit', 2013, '3:00', ['pop', ...ESC], {
    ...NATIONAL_FINAL,
    artistAliases: ['Birgit Õigemeel'],
  }),
  song('Amazing', 'Tanja', 2014, '3:00', ['pop', 'dance', ...ESC], NATIONAL_FINAL),
  song(
    'Goodbye to Yesterday',
    ['Elina Born', 'Stig Rästa'],
    2015,
    '3:00',
    ['pop', ...ESC],
    NATIONAL_FINAL,
  ),
  song('Play', 'Jüri Pootsmann', 2016, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Verona', ['Koit Toome', 'Laura'], 2017, '3:00', ['pop', ...ESC], {
    ...NATIONAL_FINAL,
    artistAliases: ['Laura Põldvere'],
  }),
  song('La forza', 'Elina Nechayeva', 2018, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Storm', 'Victor Crone', 2019, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('What Love Is', 'Uku Suviste', 2020, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('The Lucky One', 'Uku Suviste', 2021, '3:00', ['pop', ...ESC], NATIONAL_FINAL),
  song('Hope', 'Stefan', 2022, '3:00', ['pop', ...ESC], {
    ...NATIONAL_FINAL,
    artistAliases: ['Stefan Airapetjan'],
  }),
  song('Bridges', 'Alika', 2023, '3:00', ['pop', ...ESC], {
    ...NATIONAL_FINAL,
    artistAliases: ['Alika Milova'],
  }),
  song(
    '(Nendest) narkootikumidest ei tea me (küll) midagi',
    ['5miinust', 'Puuluup'],
    2024,
    '3:00',
    ['hiphop', ...ESC],
    {
      ...NATIONAL_FINAL,
      titleAliases: [
        'Nendest narkootikumidest ei tea me midagi',
        'Narkootikumidest ei tea me midagi',
      ],
    },
  ),
  song('Espresso Macchiato', 'Tommy Cash', 2025, '3:00', ['pop', ...ESC], NATIONAL_FINAL),

  // Vanilla Ninja represented Switzerland in 2005 (internal selection).
  song('Cool Vibes', 'Vanilla Ninja', 2005, '3:00', ['pop', 'rock', ...ESC]),

  // Other Estonian artists
  song('Tough Enough', 'Vanilla Ninja', 2003, '3:25', ['pop', 'rock', 'estonian']),
  song('Walking on Air', 'Kerli', 2008, '3:20', ['pop', 'estonian']),
  song('Tea Party', 'Kerli', 2010, '3:15', ['pop', 'estonian']),
]
