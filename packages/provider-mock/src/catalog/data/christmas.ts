/** Christmas songs (original recordings only — no covers). */
import type { Track } from '@firstbeat/shared'
import { song } from '../define'

export const CHRISTMAS_TRACKS: readonly Track[] = [
  song('Santa Baby', 'Eartha Kitt', 1953, '3:26', ['pop', 'christmas']),
  song('Jingle Bell Rock', 'Bobby Helms', 1957, '2:10', ['pop', 'christmas']),
  song("Rockin' Around the Christmas Tree", 'Brenda Lee', 1958, '2:06', ['pop', 'christmas'], {
    titleAliases: ['Rocking Around the Christmas Tree'],
  }),
  song('Run Rudolph Run', 'Chuck Berry', 1958, '2:43', ['rock', 'christmas']),
  song('Christmas (Baby Please Come Home)', 'Darlene Love', 1963, '2:45', ['pop', 'christmas'], {
    titleAliases: ['Baby Please Come Home'],
  }),
  song(
    "It's the Most Wonderful Time of the Year",
    'Andy Williams',
    1963,
    '2:32',
    ['pop', 'christmas'],
    {
      titleAliases: ['The Most Wonderful Time of the Year'],
    },
  ),
  song('Feliz Navidad', 'José Feliciano', 1970, '3:03', ['pop', 'christmas'], {
    artistAliases: ['Jose Feliciano'],
  }),
  song(
    'Happy Xmas (War Is Over)',
    ['John Lennon', 'Yoko Ono'],
    1971,
    '3:34',
    ['pop', 'rock', 'christmas'],
    {
      titleAliases: ['Happy Xmas', 'War Is Over', 'Happy Christmas (War Is Over)'],
      artistAliases: ['John & Yoko', 'Plastic Ono Band'],
    },
  ),
  song('Merry Xmas Everybody', 'Slade', 1973, '3:26', ['rock', 'christmas'], {
    titleAliases: ['Merry Christmas Everybody'],
  }),
  song('I Wish It Could Be Christmas Everyday', 'Wizzard', 1973, '4:43', ['rock', 'christmas'], {
    titleAliases: ['I Wish It Could Be Christmas Every Day'],
  }),
  song('Step Into Christmas', 'Elton John', 1973, '4:30', ['pop', 'christmas']),
  song('Lonely This Christmas', 'Mud', 1974, '3:20', ['pop', 'christmas']),
  song('I Believe in Father Christmas', 'Greg Lake', 1975, '3:30', ['rock', 'christmas']),
  song('Wonderful Christmastime', 'Paul McCartney', 1979, '3:46', ['pop', 'christmas']),
  song('Stop the Cavalry', 'Jona Lewie', 1980, '3:15', ['pop', 'christmas']),
  song('Christmas Wrapping', 'The Waitresses', 1981, '4:30', ['rock', 'christmas']),
  song('Last Christmas', 'Wham!', 1984, '4:28', ['pop', 'christmas'], { artistAliases: ['Wham'] }),
  song("Do They Know It's Christmas?", 'Band Aid', 1984, '3:55', ['pop', 'christmas']),
  song('Merry Christmas Everyone', "Shakin' Stevens", 1985, '3:40', ['pop', 'christmas'], {
    artistAliases: ['Shakin Stevens', 'Shaky'],
  }),
  song('Driving Home for Christmas', 'Chris Rea', 1986, '4:00', ['pop', 'rock', 'christmas']),
  song('Fairytale of New York', ['The Pogues', 'Kirsty MacColl'], 1987, '4:36', [
    'rock',
    'christmas',
  ]),
  song('All I Want for Christmas Is You', 'Mariah Carey', 1994, '4:01', ['pop', 'christmas']),
  song(
    "Christmas Time (Don't Let the Bells End)",
    'The Darkness',
    2003,
    '3:38',
    ['rock', 'christmas'],
    {
      titleAliases: ['Christmas Time'],
    },
  ),
  song('Christmas Lights', 'Coldplay', 2010, '4:02', ['rock', 'christmas']),
  song('Mistletoe', 'Justin Bieber', 2011, '3:02', ['pop', 'christmas']),
  song('Underneath the Tree', 'Kelly Clarkson', 2013, '3:50', ['pop', 'christmas']),
  song('One More Sleep', 'Leona Lewis', 2013, '3:30', ['pop', 'christmas']),
  song('Santa Tell Me', 'Ariana Grande', 2014, '3:24', ['pop', 'christmas']),
  song('Snowman', 'Sia', 2017, '2:45', ['pop', 'christmas']),
  song('Christmas Tree Farm', 'Taylor Swift', 2019, '3:48', ['pop', 'christmas']),
  song('Merry Christmas', ['Ed Sheeran', 'Elton John'], 2021, '3:28', ['pop', 'christmas']),
]
