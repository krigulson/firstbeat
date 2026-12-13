/** 1950s–1960s classics (not tied to a decade category; available in "free" and genre categories). */
import type { Track } from '@firstbeat/shared'
import { song } from '../define'

export const CLASSIC_TRACKS: readonly Track[] = [
  song("Your Cheatin' Heart", 'Hank Williams', 1953, '2:41', ['country'], {
    titleAliases: ['Your Cheating Heart'],
  }),
  song('I Walk the Line', 'Johnny Cash', 1956, '2:45', ['country']),
  song('Jailhouse Rock', 'Elvis Presley', 1957, '2:26', ['rock', 'soundtracks'], {
    artistAliases: ['Elvis'],
  }),
  song('Johnny B. Goode', 'Chuck Berry', 1958, '2:41', ['rock'], {
    titleAliases: ['Johnny B Goode'],
  }),
  song('Crazy', 'Patsy Cline', 1961, '2:42', ['country']),
  song('Stand by Me', 'Ben E. King', 1961, '2:57', ['pop'], { artistAliases: ['Ben E King'] }),
  song('Hit the Road Jack', 'Ray Charles', 1961, '2:00', ['pop']),
  song("Can't Help Falling in Love", 'Elvis Presley', 1961, '3:02', ['pop', 'soundtracks'], {
    artistAliases: ['Elvis'],
  }),
  song('She Loves You', 'The Beatles', 1963, '2:21', ['pop', 'rock']),
  song('I Want to Hold Your Hand', 'The Beatles', 1963, '2:26', ['pop', 'rock']),
  song('You Really Got Me', 'The Kinks', 1964, '2:14', ['rock']),
  song('Yesterday', 'The Beatles', 1965, '2:05', ['pop']),
  song("(I Can't Get No) Satisfaction", 'The Rolling Stones', 1965, '3:43', ['rock'], {
    titleAliases: ['Satisfaction', "I Can't Get No Satisfaction"],
    artistAliases: ['Rolling Stones', 'The Stones'],
  }),
  song('My Generation', 'The Who', 1965, '3:18', ['rock']),
  song("California Dreamin'", 'The Mamas & the Papas', 1965, '2:42', ['pop'], {
    titleAliases: ['California Dreaming'],
    artistAliases: ['The Mamas and the Papas'],
  }),
  song('Paint It Black', 'The Rolling Stones', 1966, '3:22', ['rock'], {
    titleAliases: ['Paint It, Black'],
    artistAliases: ['Rolling Stones', 'The Stones'],
  }),
  song('Good Vibrations', 'The Beach Boys', 1966, '3:35', ['pop', 'rock']),
  song("I'm a Believer", 'The Monkees', 1966, '2:47', ['pop', 'rock']),
  song('Happy Together', 'The Turtles', 1967, '2:56', ['pop', 'rock']),
  song('Light My Fire', 'The Doors', 1967, '7:06', ['rock']),
  song('Purple Haze', 'The Jimi Hendrix Experience', 1967, '2:50', ['rock'], {
    artistAliases: ['Jimi Hendrix'],
  }),
  song('A Whiter Shade of Pale', 'Procol Harum', 1967, '4:06', ['pop', 'rock']),
  song('What a Wonderful World', 'Louis Armstrong', 1967, '2:21', ['pop']),
  song("Ain't No Mountain High Enough", ['Marvin Gaye', 'Tammi Terrell'], 1967, '2:30', ['pop']),
  song("(Sittin' On) The Dock of the Bay", 'Otis Redding', 1968, '2:44', ['pop'], {
    titleAliases: ['The Dock of the Bay', "Sittin' On the Dock of the Bay", 'Dock of the Bay'],
  }),
  song('Hey Jude', 'The Beatles', 1968, '7:11', ['pop', 'rock']),
  song('Born to Be Wild', 'Steppenwolf', 1968, '3:30', ['rock']),
  song('Wichita Lineman', 'Glen Campbell', 1968, '3:03', ['country']),
  song('Stand by Your Man', 'Tammy Wynette', 1968, '2:41', ['country']),
  song('Here Comes the Sun', 'The Beatles', 1969, '3:05', ['pop', 'rock']),
  song('Fortunate Son', 'Creedence Clearwater Revival', 1969, '2:20', ['rock'], {
    artistAliases: ['CCR'],
  }),
  song('Proud Mary', 'Creedence Clearwater Revival', 1969, '3:07', ['rock'], {
    artistAliases: ['CCR'],
  }),
  song('Venus', 'Shocking Blue', 1969, '3:05', ['pop', 'rock']),
  song('Sweet Caroline', 'Neil Diamond', 1969, '3:21', ['pop']),
]
