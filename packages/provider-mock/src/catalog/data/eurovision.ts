/**
 * Eurovision Song Contest winners and well-known entries (non-Estonian; see estonian.ts).
 * Year = contest year. These entries were released in their contest year.
 */
import type { Track } from '@firstbeat/shared'
import { song } from '../define'

export const EUROVISION_TRACKS: readonly Track[] = [
  song('Volare (Nel blu dipinto di blu)', 'Domenico Modugno', 1958, '3:35', ['pop', 'eurovision'], {
    titleAliases: ['Nel blu dipinto di blu', 'Volare'],
  }),
  song('Poupée de cire, poupée de son', 'France Gall', 1965, '2:32', ['pop', 'eurovision']),
  song('Puppet on a String', 'Sandie Shaw', 1967, '2:20', ['pop', 'eurovision']),
  song('Boom Bang-a-Bang', 'Lulu', 1969, '2:20', ['pop', 'eurovision']),
  song('All Kinds of Everything', 'Dana', 1970, '2:55', ['pop', 'eurovision']),
  song('Après toi', 'Vicky Leandros', 1972, '3:30', ['pop', 'eurovision']),
  song('Waterloo', 'ABBA', 1974, '2:46', ['pop', 'eurovision']),
  song('Ding-a-dong', 'Teach-In', 1975, '2:20', ['pop', 'eurovision']),
  song('Save Your Kisses for Me', 'Brotherhood of Man', 1976, '3:05', ['pop', 'eurovision']),
  song("L'oiseau et l'enfant", 'Marie Myriam', 1977, '3:05', ['pop', 'eurovision']),
  song('A-Ba-Ni-Bi', ['Izhar Cohen', 'Alphabeta'], 1978, '3:00', ['pop', 'eurovision']),
  song('Hallelujah', ['Milk and Honey', 'Gali Atari'], 1979, '3:00', ['pop', 'eurovision']),
  song("What's Another Year", 'Johnny Logan', 1980, '3:00', ['pop', 'eurovision']),
  song('Making Your Mind Up', 'Bucks Fizz', 1981, '2:38', ['pop', 'eurovision']),
  song('Ein bißchen Frieden', 'Nicole', 1982, '3:00', ['pop', 'eurovision'], {
    titleAliases: ['A Little Peace'],
  }),
  song('Diggi-Loo Diggi-Ley', 'Herreys', 1984, '3:00', ['pop', 'eurovision'], {
    artistAliases: ['The Herreys'],
  }),
  song('La det swinge', 'Bobbysocks!', 1985, '3:00', ['pop', 'eurovision'], {
    artistAliases: ['Bobbysocks'],
  }),
  song("J'aime la vie", 'Sandra Kim', 1986, '3:00', ['pop', 'eurovision']),
  song('Hold Me Now', 'Johnny Logan', 1987, '3:00', ['pop', 'eurovision']),
  song('Ne partez pas sans moi', 'Céline Dion', 1988, '3:00', ['pop', 'eurovision'], {
    artistAliases: ['Celine Dion'],
  }),
  song('Rock Me', 'Riva', 1989, '3:00', ['pop', 'eurovision']),
  song('Insieme: 1992', 'Toto Cutugno', 1990, '3:00', ['pop', 'eurovision'], {
    titleAliases: ['Insieme 1992', 'Insieme'],
  }),
  song('Fångad av en stormvind', 'Carola', 1991, '3:00', ['pop', 'eurovision'], {
    titleAliases: ['Captured by a Lovestorm'],
  }),
  song('Why Me?', 'Linda Martin', 1992, '3:00', ['pop', 'eurovision']),
  song('In Your Eyes', 'Niamh Kavanagh', 1993, '3:00', ['pop', 'eurovision']),
  song('Nocturne', 'Secret Garden', 1995, '3:00', ['eurovision']),
  song('The Voice', 'Eimear Quinn', 1996, '3:00', ['eurovision']),
  song('Ooh Aah... Just a Little Bit', 'Gina G', 1996, '3:24', ['pop', 'dance', 'eurovision'], {
    titleAliases: ['Ooh Aah Just a Little Bit', 'Just a Little Bit'],
  }),
  song('Love Shine a Light', 'Katrina and the Waves', 1997, '3:00', ['pop', 'rock', 'eurovision']),
  song('Diva', 'Dana International', 1998, '3:00', ['pop', 'dance', 'eurovision']),
  song('Take Me to Your Heaven', 'Charlotte Nilsson', 1999, '3:00', ['pop', 'eurovision'], {
    artistAliases: ['Charlotte Perrelli'],
  }),
  song('Fly on the Wings of Love', 'Olsen Brothers', 2000, '3:00', ['pop', 'eurovision'], {
    artistAliases: ['The Olsen Brothers', 'Brødrene Olsen'],
  }),
  song('I Wanna', 'Marie N', 2002, '3:00', ['pop', 'eurovision']),
  song('Everyway That I Can', 'Sertab Erener', 2003, '3:00', ['pop', 'dance', 'eurovision']),
  song('My Number One', 'Helena Paparizou', 2005, '3:00', ['pop', 'dance', 'eurovision']),
  song('Hard Rock Hallelujah', 'Lordi', 2006, '3:00', ['rock', 'eurovision']),
  song('Molitva', 'Marija Šerifović', 2007, '3:00', ['pop', 'eurovision']),
  song('Dancing Lasha Tumbai', 'Verka Serduchka', 2007, '3:00', ['pop', 'dance', 'eurovision']),
  song('Believe', 'Dima Bilan', 2008, '3:00', ['pop', 'eurovision']),
  song('Fairytale', 'Alexander Rybak', 2009, '3:03', ['pop', 'eurovision']),
  song('Satellite', 'Lena', 2010, '2:54', ['pop', 'eurovision'], {
    artistAliases: ['Lena Meyer-Landrut'],
  }),
  song('Run Away', ['SunStroke Project', 'Olia Tira'], 2010, '3:00', [
    'pop',
    'dance',
    'eurovision',
  ]),
  song('Running Scared', ['Ell', 'Nikki'], 2011, '3:00', ['pop', 'eurovision'], {
    artistAliases: ['Ell & Nikki'],
  }),
  song('Euphoria', 'Loreen', 2012, '3:01', ['pop', 'dance', 'eurovision']),
  song('Only Teardrops', 'Emmelie de Forest', 2013, '3:03', ['pop', 'eurovision']),
  song('Rise Like a Phoenix', 'Conchita Wurst', 2014, '3:00', ['pop', 'eurovision']),
  song('Heroes', 'Måns Zelmerlöw', 2015, '3:10', ['pop', 'dance', 'eurovision']),
  song('1944', 'Jamala', 2016, '3:00', ['pop', 'eurovision']),
  song('Amar pelos dois', 'Salvador Sobral', 2017, '3:00', ['eurovision']),
  song('Toy', 'Netta', 2018, '3:00', ['pop', 'dance', 'eurovision']),
  song('Fuego', 'Eleni Foureira', 2018, '3:05', ['pop', 'dance', 'eurovision']),
  song('Arcade', 'Duncan Laurence', 2019, '3:03', ['pop', 'eurovision']),
  song('Zitti e buoni', 'Måneskin', 2021, '3:14', ['rock', 'eurovision']),
  song('Stefania', 'Kalush Orchestra', 2022, '2:50', ['hiphop', 'eurovision']),
  song('Space Man', 'Sam Ryder', 2022, '3:10', ['pop', 'rock', 'eurovision']),
  song('Tattoo', 'Loreen', 2023, '3:03', ['pop', 'eurovision']),
  song('Cha Cha Cha', 'Käärijä', 2023, '2:55', ['pop', 'dance', 'eurovision']),
  song('The Code', 'Nemo', 2024, '3:00', ['pop', 'eurovision']),
  song('Wasted Love', 'JJ', 2025, '3:00', ['pop', 'eurovision']),
]
