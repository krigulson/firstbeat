/**
 * Background music played between rounds (D-024). License-free only — see public/music/CREDITS.md.
 * To swap the music, change the files in public/music and this list.
 */
export interface BackgroundTrack {
  src: string
  title: string
  author: string
  license: string
}

export const BACKGROUND_TRACKS: readonly BackgroundTrack[] = [
  { src: '/music/synth-pop-4-on-the-floor.mp3', title: 'Synth pop with 4 on the floor', author: 'Mesostic', license: 'CC0 1.0' },
  { src: '/music/happy-happy-hardpopcoretastic.mp3', title: 'Happy Happy HardPopCoreTastic', author: 'Mesostic', license: 'CC0 1.0' },
]
