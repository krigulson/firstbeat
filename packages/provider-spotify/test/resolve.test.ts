import type { Track } from '@firstbeat/shared'
import { describe, expect, it } from 'vitest'
import {
  createSpotifyDeviceLookup,
  fitClipStartMs,
  loadSpotifyConfig,
  parseSpotifyTrack,
  pickSpotifyMatch,
  simplifyForMatch,
} from '../src'
import { FakeFetch, enabledConfig, json, spotifyTrackJson, staticTokens } from './helpers'

const API = 'https://api.spotify.com/v1'

function builtin(title: string, artists: string[], extra: Partial<Track> = {}): Track {
  return {
    id: `builtin:${title}`,
    provider: 'builtin',
    providerTrackId: title,
    title,
    titleAliases: [],
    artists,
    artistAliases: [],
    originalYear: 1990,
    yearSource: 'curated',
    yearReliability: 'reliable',
    durationMs: 200_000,
    artworkUrl: null,
    tags: { genres: [], regions: [], themes: [] },
    version: 'original',
    attribution: null,
    ...extra,
  } as Track
}

const spotify = (name: string, artists: string[], id = '4u7EnebtmKWzUH433cf5Qv') =>
  parseSpotifyTrack(spotifyTrackJson({ id, name, artists: artists.map((a) => ({ name: a })) }))!

describe('Spotify track matching', () => {
  it('simplifies names for comparison', () => {
    expect(simplifyForMatch('Bohemian Rhapsody - Remastered 2011')).toBe('bohemian rhapsody')
    expect(simplifyForMatch('Kõik on hästi!')).toBe('koik on hasti')
    expect(simplifyForMatch('Simon & Garfunkel')).toBe('simon and garfunkel')
    expect(simplifyForMatch('Song (feat. Someone)')).toBe('song feat someone')
  })

  it('requires both the title and an artist to match', () => {
    const wanted = builtin('Rocket Man (I Think It\'s Going to Be a Long, Long Time)', ['Elton John'])
    const right = spotify('Rocket Man (I Think It\'s Going To Be A Long, Long Time)', ['Elton John'])
    const cover = spotify('Rocket Man (I Think It\'s Going To Be A Long, Long Time)', ['Kate Bush'], 'CoverCoverCoverCover01')
    const other = spotify('Your Song', ['Elton John'], 'OtherOtherOtherOther01')
    expect(pickSpotifyMatch(wanted, [cover, other, right])).toBe(right)
    expect(pickSpotifyMatch(wanted, [cover, other])).toBeNull()
  })

  it('accepts aliases and prefers studio recordings over live versions and remixes', () => {
    const wanted = builtin('Eesti muld ja Eesti süda', ['Ivo Linna', 'Rock Hotel'])
    const live = spotify('Eesti muld ja Eesti süda - Live', ['Ivo Linna'], 'LiveLiveLiveLiveLive01')
    const studio = spotify('Eesti muld ja Eesti süda', ['Ivo Linna', 'Rock Hotel'], 'StudioStudioStudioSt01')
    expect(pickSpotifyMatch(wanted, [live, studio])).toBe(studio)
    expect(pickSpotifyMatch(wanted, [live])).toBe(live)
    const aliased = builtin('Wannabe', ['Spice Girls'], { titleAliases: [] , artistAliases: ['The Spice Girls'] })
    expect(pickSpotifyMatch(aliased, [spotify('Wannabe - Radio Edit', ['The Spice Girls'])])).not.toBeNull()
  })

  it('keeps a clip inside the actual recording', () => {
    expect(fitClipStartMs({ startMs: 60_000, durationMs: 10_000 }, 200_000)).toBe(60_000)
    expect(fitClipStartMs({ startMs: 60_000, durationMs: 10_000 }, 70_000)).toBe(57_000)
    expect(fitClipStartMs({ startMs: 60_000, durationMs: 10_000 }, 12_000)).toBe(0)
    expect(fitClipStartMs({ startMs: 60_000, durationMs: 10_000 }, null)).toBe(60_000)
  })
})

describe('createSpotifyDeviceLookup', () => {
  it('uses the device the host picked, and only that one', async () => {
    const { chooseSpotifyDevice } = await import('../src')
    const devices = [
      { id: 'mac', name: 'MacBook', type: 'Computer', isActive: true, isRestricted: false, supportsVolume: true, volumePercent: 50 },
      { id: 'tv', name: 'LG TV', type: 'TV', isActive: false, isRestricted: false, supportsVolume: false, volumePercent: null },
      { id: 'locked', name: 'Locked', type: 'Speaker', isActive: false, isRestricted: true, supportsVolume: true, volumePercent: 10 },
    ]
    expect(chooseSpotifyDevice(devices, null, 'tv')?.id).toBe('tv')
    // A pick is binding: never silently play somewhere else (owner's TV-app report).
    expect(chooseSpotifyDevice(devices, null, 'locked')).toBeNull()
    expect(chooseSpotifyDevice(devices, null, 'gone')).toBeNull()
    expect(chooseSpotifyDevice(devices, 'lg tv', null)?.id).toBe('tv')
    expect(chooseSpotifyDevice(devices, null, null)?.id).toBe('mac')
  })

  it('is gated like every other factory', () => {
    expect(() => createSpotifyDeviceLookup({ config: loadSpotifyConfig({}), tokensForRoom: () => null })).toThrow()
  })

  it('reports the device playback would use', async () => {
    const fake = new FakeFetch()
    const lookup = createSpotifyDeviceLookup({
      config: enabledConfig(),
      tokensForRoom: (roomId) => (roomId === 'room-1' ? staticTokens('t') : null),
      fetch: fake.fetch,
    })
    expect(await lookup('other')).toEqual({ status: 'not_authorized' })
    fake.on('GET', `${API}/me/player/devices`, () =>
      json(200, { devices: [{ id: 'd1', name: 'MacBook', type: 'Computer', is_active: true, is_restricted: false }] }),
    )
    expect(await lookup('room-1')).toEqual({ status: 'ok', name: 'MacBook', type: 'Computer' })
    fake.on('GET', `${API}/me/player/devices`, () => json(200, { devices: [] }))
    expect(await lookup('room-1')).toEqual({ status: 'no_device' })
  })
})
