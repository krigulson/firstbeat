import { describe, expect, it } from 'vitest'
import { buildAnswerOptions, displayTitle } from '../src/rooms/answer-options'
import { makeTrack } from './helpers/fake-providers'

const t = (n: number, title: string, artist: string) => makeTrack(n, { title, artists: [artist] })

describe('multiple-choice answer options (D-024)', () => {
  const song = t(1, 'Bohemian Rhapsody - Remastered 2011', 'Queen')
  const sameArtist = [t(2, "Don't Stop Me Now", 'Queen'), t(3, 'Somebody to Love', 'Queen'), t(4, 'Bohemian Rhapsody (Live Aid)', 'Queen'), t(5, 'Radio Ga Ga', 'Queen'), t(6, 'Killer Queen', 'Queen')]
  const similar = [
    t(10, 'Hotel California', 'Eagles'),
    t(11, 'Stairway to Heaven', 'Led Zeppelin'),
    t(12, 'Dream On', 'Aerosmith'),
    t(13, 'Go Your Own Way', 'Fleetwood Mac'),
    t(14, 'More Than a Feeling', 'Boston'),
    t(15, 'Africa', 'Toto'),
    t(16, 'Another Hit', 'Queens of the Stone Age'),
  ]

  it('six titles and six artists, the right one included exactly once, version info stripped', () => {
    const o = buildAnswerOptions(song, { sameArtist, similar }, () => 0.42)
    expect(o.title).toHaveLength(6)
    expect(o.artist).toHaveLength(6)
    expect(o.title!.filter((x) => x === 'Bohemian Rhapsody')).toHaveLength(1)
    expect(o.title!.some((x) => /remaster/i.test(x))).toBe(false)
    expect(o.artist!.filter((x) => x === 'Queen')).toHaveLength(1)
  })

  it('wrong titles start with the same artist; a live version of the right song is never a wrong option', () => {
    const o = buildAnswerOptions(song, { sameArtist, similar }, () => 0)
    const queenSongs = ["Don't Stop Me Now", 'Somebody to Love', 'Radio Ga Ga', 'Killer Queen']
    expect(o.title!.filter((x) => queenSongs.includes(x)).length).toBe(3)
    expect(o.title!.filter((x) => /bohemian/i.test(x))).toEqual(['Bohemian Rhapsody'])
  })

  it('never offers a wrong artist that the answer engine would accept for the right one', () => {
    const o = buildAnswerOptions(t(20, 'Song', 'Queen'), { sameArtist: [], similar: [t(21, 'X', 'Quen'), t(22, 'Y', 'The Queen'), ...similar] })
    expect(o.artist).not.toContain('Quen')
    expect(o.artist).not.toContain('The Queen')
  })

  it('no options for a criterion with fewer than three wrong choices', () => {
    const o = buildAnswerOptions(song, { sameArtist: [], similar: similar.slice(0, 2) })
    expect(o.title).toBeUndefined()
    expect(o.artist).toBeUndefined()
  })

  it('displayTitle keeps real brackets of the title', () => {
    expect(displayTitle('(I Can\'t Get No) Satisfaction')).toBe("(I Can't Get No) Satisfaction")
    expect(displayTitle('Song (feat. Someone)')).toBe('Song')
    expect(displayTitle('Song - Radio Edit')).toBe('Song')
  })
})
