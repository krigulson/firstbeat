/** Songs written for / first released on a film soundtrack. */
import type { Track } from '@firstbeat/shared'
import { song } from '../define'

export const SOUNDTRACK_TRACKS: readonly Track[] = [
  song('Goldfinger', 'Shirley Bassey', 1964, '2:48', ['pop', 'soundtracks']),
  song('Mrs. Robinson', 'Simon & Garfunkel', 1968, '4:02', ['pop', 'rock', 'soundtracks'], {
    titleAliases: ['Mrs Robinson'],
    artistAliases: ['Simon and Garfunkel'],
  }),
  song('Theme from Shaft', 'Isaac Hayes', 1971, '4:39', ['soundtracks'], {
    titleAliases: ['Shaft'],
  }),
  song('Diamonds Are Forever', 'Shirley Bassey', 1971, '2:45', ['pop', 'soundtracks']),
  song('Live and Let Die', ['Paul McCartney', 'Wings'], 1973, '3:12', ['rock', 'soundtracks'], {
    artistAliases: ['Paul McCartney & Wings'],
  }),
  song('Car Wash', 'Rose Royce', 1976, '3:18', ['dance', 'soundtracks']),
  song('Nobody Does It Better', 'Carly Simon', 1977, '3:31', ['pop', 'soundtracks']),
  song("Stayin' Alive", 'Bee Gees', 1977, '4:45', ['pop', 'dance', 'soundtracks'], {
    titleAliases: ['Staying Alive'],
    artistAliases: ['The Bee Gees'],
  }),
  song('How Deep Is Your Love', 'Bee Gees', 1977, '4:05', ['pop', 'soundtracks'], {
    artistAliases: ['The Bee Gees'],
  }),
  song('Night Fever', 'Bee Gees', 1977, '3:31', ['pop', 'dance', 'soundtracks'], {
    artistAliases: ['The Bee Gees'],
  }),
  song("You're the One That I Want", ['John Travolta', 'Olivia Newton-John'], 1978, '2:49', [
    'pop',
    'soundtracks',
  ]),
  song('Summer Nights', ['John Travolta', 'Olivia Newton-John'], 1978, '3:36', [
    'pop',
    'soundtracks',
  ]),
  song('Grease', 'Frankie Valli', 1978, '3:25', ['pop', 'soundtracks']),
  song('9 to 5', 'Dolly Parton', 1980, '2:45', ['country', 'pop', 'soundtracks'], {
    titleAliases: ['Nine to Five', '9 to 5'],
  }),
  song('On the Road Again', 'Willie Nelson', 1980, '2:33', ['country', 'soundtracks']),
  song('Call Me', 'Blondie', 1980, '3:32', ['pop', 'rock', 'soundtracks']),
  song('For Your Eyes Only', 'Sheena Easton', 1981, '3:03', ['pop', 'soundtracks']),
  song('Eye of the Tiger', 'Survivor', 1982, '4:04', ['rock', 'soundtracks']),
  song('Up Where We Belong', ['Joe Cocker', 'Jennifer Warnes'], 1982, '3:52', [
    'pop',
    'soundtracks',
  ]),
  song(
    'Flashdance... What a Feeling',
    'Irene Cara',
    1983,
    '3:53',
    ['pop', 'dance', 'soundtracks'],
    {
      titleAliases: ['What a Feeling', 'Flashdance What a Feeling', 'Flashdance'],
    },
  ),
  song('Maniac', 'Michael Sembello', 1983, '4:04', ['pop', 'dance', 'soundtracks']),
  song('Footloose', 'Kenny Loggins', 1984, '3:46', ['pop', 'rock', 'soundtracks']),
  song('Holding Out for a Hero', 'Bonnie Tyler', 1984, '5:49', ['pop', 'rock', 'soundtracks']),
  song('Ghostbusters', 'Ray Parker Jr.', 1984, '4:06', ['pop', 'soundtracks'], {
    artistAliases: ['Ray Parker Jr'],
  }),
  song('Purple Rain', ['Prince', 'The Revolution'], 1984, '8:41', ['rock', 'soundtracks'], {
    artistAliases: ['Prince and The Revolution'],
  }),
  song('When Doves Cry', 'Prince', 1984, '5:52', ['pop', 'soundtracks']),
  song("Don't You (Forget About Me)", 'Simple Minds', 1985, '4:20', ['rock', 'soundtracks'], {
    titleAliases: ["Don't You Forget About Me"],
  }),
  song(
    'The Power of Love',
    'Huey Lewis and the News',
    1985,
    '3:58',
    ['pop', 'rock', 'soundtracks'],
    {
      artistAliases: ['Huey Lewis & the News', 'Huey Lewis'],
    },
  ),
  song('A View to a Kill', 'Duran Duran', 1985, '3:34', ['pop', 'soundtracks']),
  song("St. Elmo's Fire (Man in Motion)", 'John Parr', 1985, '4:10', ['rock', 'soundtracks'], {
    titleAliases: ["St. Elmo's Fire", 'Man in Motion'],
  }),
  song('Take My Breath Away', 'Berlin', 1986, '4:11', ['pop', 'soundtracks']),
  song('Danger Zone', 'Kenny Loggins', 1986, '3:36', ['rock', 'soundtracks'], {
    titleAliases: ['Highway to the Danger Zone'],
  }),
  song('Glory of Love', 'Peter Cetera', 1986, '4:20', ['pop', 'soundtracks']),
  song(
    "(I've Had) The Time of My Life",
    ['Bill Medley', 'Jennifer Warnes'],
    1987,
    '4:50',
    ['pop', 'soundtracks'],
    {
      titleAliases: ['The Time of My Life', "I've Had the Time of My Life"],
    },
  ),
  song("Nothing's Gonna Stop Us Now", 'Starship', 1987, '4:30', ['pop', 'rock', 'soundtracks']),
  song('The Living Daylights', 'a-ha', 1987, '4:14', ['pop', 'soundtracks'], {
    artistAliases: ['aha', 'A-ha'],
  }),
  song('Kokomo', 'The Beach Boys', 1988, '3:36', ['pop', 'soundtracks']),
  song('Under the Sea', 'Samuel E. Wright', 1989, '3:15', ['soundtracks'], {
    artistAliases: ['Samuel Wright'],
  }),
  song('Fight the Power', 'Public Enemy', 1989, '4:42', ['hiphop', 'soundtracks']),
  song(
    'Beauty and the Beast',
    ['Céline Dion', 'Peabo Bryson'],
    1991,
    '4:04',
    ['pop', 'soundtracks'],
    {
      artistAliases: ['Celine Dion'],
    },
  ),
  song(
    '(Everything I Do) I Do It for You',
    'Bryan Adams',
    1991,
    '6:34',
    ['pop', 'rock', 'soundtracks'],
    {
      titleAliases: ['Everything I Do', 'Everything I Do I Do It for You', 'I Do It for You'],
    },
  ),
  song('A Whole New World', ['Peabo Bryson', 'Regina Belle'], 1992, '4:08', ['pop', 'soundtracks']),
  song('Can You Feel the Love Tonight', 'Elton John', 1994, '4:00', ['pop', 'soundtracks']),
  song('GoldenEye', 'Tina Turner', 1995, '5:08', ['pop', 'soundtracks'], {
    titleAliases: ['Golden Eye'],
  }),
  song("Gangsta's Paradise", ['Coolio', 'L.V.'], 1995, '4:00', ['hiphop', 'soundtracks'], {
    titleAliases: ['Gangstas Paradise'],
  }),
  song("You've Got a Friend in Me", 'Randy Newman', 1995, '2:04', ['pop', 'soundtracks']),
  song('Men in Black', 'Will Smith', 1997, '3:47', ['hiphop', 'soundtracks']),
  song('My Heart Will Go On', 'Céline Dion', 1997, '4:40', ['pop', 'soundtracks'], {
    artistAliases: ['Celine Dion'],
  }),
  song('Iris', 'Goo Goo Dolls', 1998, '4:49', ['rock', 'soundtracks'], {
    artistAliases: ['The Goo Goo Dolls'],
  }),
  song("I Don't Want to Miss a Thing", 'Aerosmith', 1998, '4:58', ['rock', 'soundtracks']),
  song('When You Believe', ['Mariah Carey', 'Whitney Houston'], 1998, '4:32', [
    'pop',
    'soundtracks',
  ]),
  song("Can't Fight the Moonlight", 'LeAnn Rimes', 2000, '3:35', ['country', 'pop', 'soundtracks']),
  song('Hero', ['Chad Kroeger', 'Josey Scott'], 2002, '3:20', ['rock', 'soundtracks']),
  song('Lose Yourself', 'Eminem', 2002, '5:26', ['hiphop', 'soundtracks']),
  song('Accidentally in Love', 'Counting Crows', 2004, '3:08', ['pop', 'rock', 'soundtracks']),
  song('You Know My Name', 'Chris Cornell', 2006, '4:01', ['rock', 'soundtracks']),
  song('Skyfall', 'Adele', 2012, '4:46', ['pop', 'soundtracks']),
  song('Let It Go', 'Idina Menzel', 2013, '3:44', ['pop', 'soundtracks']),
  song('Happy', 'Pharrell Williams', 2013, '3:53', ['pop', 'soundtracks'], {
    artistAliases: ['Pharrell'],
  }),
  song('Love Me like You Do', 'Ellie Goulding', 2015, '4:12', ['pop', 'soundtracks']),
  song('See You Again', ['Wiz Khalifa', 'Charlie Puth'], 2015, '3:49', [
    'pop',
    'hiphop',
    'soundtracks',
  ]),
  song("Writing's on the Wall", 'Sam Smith', 2015, '4:38', ['pop', 'soundtracks']),
  song(
    "Can't Stop the Feeling!",
    'Justin Timberlake',
    2016,
    '3:56',
    ['pop', 'dance', 'soundtracks'],
    {
      titleAliases: ["Can't Stop the Feeling"],
    },
  ),
  song('City of Stars', ['Ryan Gosling', 'Emma Stone'], 2016, '2:29', ['soundtracks']),
  song("How Far I'll Go", 'Auliʻi Cravalho', 2016, '2:43', ['pop', 'soundtracks'], {
    artistAliases: ["Auli'i Cravalho"],
  }),
  song("You're Welcome", 'Dwayne Johnson', 2016, '2:44', ['soundtracks'], {
    artistAliases: ['The Rock'],
  }),
  song('This Is Me', ['Keala Settle', 'The Greatest Showman Ensemble'], 2017, '3:54', [
    'pop',
    'soundtracks',
  ]),
  song('Shallow', ['Lady Gaga', 'Bradley Cooper'], 2018, '3:35', ['pop', 'rock', 'soundtracks']),
  song(
    'Sunflower (Spider-Man: Into the Spider-Verse)',
    ['Post Malone', 'Swae Lee'],
    2018,
    '2:38',
    ['pop', 'hiphop', 'soundtracks'],
    {
      titleAliases: ['Sunflower'],
    },
  ),
  song('No Time to Die', 'Billie Eilish', 2020, '4:02', ['pop', 'soundtracks']),
  song(
    "We Don't Talk About Bruno",
    [
      'Carolina Gaitán',
      'Mauro Castillo',
      'Adassa',
      'Rhenzy Feliz',
      'Diane Guerrero',
      'Stephanie Beatriz',
    ],
    2021,
    '3:36',
    ['pop', 'soundtracks'],
    { artistAliases: ['Encanto Cast', 'Cast of Encanto'] },
  ),
  song('Hold My Hand', 'Lady Gaga', 2022, '3:44', ['pop', 'rock', 'soundtracks']),
  song('What Was I Made For?', 'Billie Eilish', 2023, '3:42', ['pop', 'soundtracks'], {
    titleAliases: ['What Was I Made For'],
  }),
  song('Dance the Night', 'Dua Lipa', 2023, '2:56', ['pop', 'dance', 'soundtracks']),
  song("I'm Just Ken", 'Ryan Gosling', 2023, '3:44', ['pop', 'rock', 'soundtracks']),
  song(
    'Golden',
    ['HUNTR/X', 'EJAE', 'Audrey Nuna', 'Rei Ami'],
    2025,
    '3:14',
    ['pop', 'soundtracks'],
    {
      artistAliases: ['Huntrix', 'KPop Demon Hunters'],
    },
  ),
]
