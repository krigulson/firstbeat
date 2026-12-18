import { describe, expect, it } from 'vitest'
import { createSpotifyPlaylists, loadSpotifyConfig } from '../src'
import { FakeFetch, enabledConfig, json, spotifyTrackJson, staticTokens } from './helpers'

const API = 'https://api.spotify.com/v1'
const ID = (c: string) => c.repeat(22)

function setup() {
  const fake = new FakeFetch()
  const playlists = createSpotifyPlaylists({ config: enabledConfig(), tokens: staticTokens('t'), fetch: fake.fetch })
  return { fake, playlists }
}

describe('own Spotify playlists (D-023)', () => {
  it('is gated like every other factory', () => {
    expect(() => createSpotifyPlaylists({ config: loadSpotifyConfig({}), tokens: staticTokens('t') })).toThrow()
  })

  it('lists the account’s playlists and marks which ones Spotify lets us read', async () => {
    const { fake, playlists } = setup()
    fake.on('GET', `${API}/me`, () => json(200, { id: 'eduard' }))
    fake.on('GET', `${API}/me/playlists`, () =>
      json(200, {
        items: [
          { id: ID('a'), name: 'Eesti 90ndad (minu)', owner: { id: 'eduard' }, items: { total: 120 }, images: [{ url: 'https://i.scdn.co/a', width: 640 }] },
          { id: ID('b'), name: 'Spotify: Eesti hitid', owner: { id: 'spotify' }, tracks: { total: 50 } },
          { id: ID('c'), name: 'Ühine pidu', owner: { id: 'friend' }, collaborative: true },
          { id: 'not-a-playlist-id', name: 'broken' },
        ],
      }),
    )
    expect(await playlists.list()).toEqual([
      { id: ID('a'), name: 'Eesti 90ndad (minu)', trackCount: 120, readable: true, imageUrl: 'https://i.scdn.co/a' },
      { id: ID('b'), name: 'Spotify: Eesti hitid', trackCount: 50, readable: false, imageUrl: null },
      { id: ID('c'), name: 'Ühine pidu', trackCount: null, readable: true, imageUrl: null },
    ])
  })

  it('reads a playlist’s songs (new `item` and old `track` shapes), skipping local files', async () => {
    const { fake, playlists } = setup()
    fake.on('GET', `${API}/playlists/${ID('a')}/items`, () =>
      json(200, {
        items: [
          { item: spotifyTrackJson({ id: ID('x'), name: 'Kaelakee hääl' }) },
          { track: spotifyTrackJson({ id: ID('y'), name: 'Mere lapsed' }) },
          { item: spotifyTrackJson({ id: ID('z'), is_local: true }) },
          { item: null },
        ],
      }),
    )
    expect((await playlists.tracks(ID('a'))).map((t) => t.title)).toEqual(['Kaelakee hääl', 'Mere lapsed'])
    expect(await playlists.tracks('../me')).toEqual([])
  })

  it('falls back to the older /tracks path when /items does not exist', async () => {
    const { fake, playlists } = setup()
    fake.on('GET', `${API}/playlists/${ID('a')}/items`, () => json(404, { error: { status: 404, message: 'Not found' } }))
    fake.on('GET', `${API}/playlists/${ID('a')}/tracks`, () => json(200, { items: [{ track: spotifyTrackJson({ id: ID('q') }) }] }))
    expect(await playlists.tracks(ID('a'))).toHaveLength(1)
  })
})

describe('saving a game as a private playlist (D-024)', () => {
  const spotifySong = (id: string, title: string) => ({
    id: `spotify:${id}`,
    provider: 'spotify' as const,
    providerTrackId: id,
    title,
    titleAliases: [],
    artists: ['Queen'],
    artistAliases: [],
    originalYear: 1975,
    yearSource: 'reference_database' as const,
    yearReliability: 'reliable' as const,
    durationMs: 200_000,
    artworkUrl: null,
    tags: { genres: [], regions: [], themes: [] },
    version: 'original' as const,
    attribution: null,
  })

  it('creates a PRIVATE playlist and adds the songs, skipping what Spotify does not have', async () => {
    const { fake, playlists } = setup()
    fake.on('POST', `${API}/me/playlists`, () => json(201, { id: ID('p'), external_urls: { spotify: `https://open.spotify.com/playlist/${ID('p')}` } }))
    fake.on('POST', `${API}/playlists/${ID('p')}/items`, () => json(201, { snapshot_id: 's' }))
    // A built-in song that Spotify search cannot find.
    fake.on('GET', `${API}/search`, () => json(200, { tracks: { items: [] } }))
    const builtin = { ...spotifySong(ID('x'), 'Unknown song'), id: 'builtin:abc', provider: 'builtin' as const }
    const result = await playlists.create('FIRSTBEAT 18.12.2026', 'Songs of the game', [spotifySong(ID('a'), 'Bohemian Rhapsody'), builtin, spotifySong(ID('a'), 'Bohemian Rhapsody')])
    expect(result).toEqual({ id: ID('p'), url: `https://open.spotify.com/playlist/${ID('p')}`, added: 1, skipped: 2 })
    const [create] = fake.calledWith('POST', `${API}/me/playlists`)
    expect(JSON.parse(String(create!.body))).toMatchObject({ name: 'FIRSTBEAT 18.12.2026', public: false })
    const [add] = fake.calledWith('POST', `${API}/playlists/${ID('p')}/items`)
    expect(JSON.parse(String(add!.body))).toEqual({ uris: [`spotify:track:${ID('a')}`] })
  })

  it('falls back to the older create and add endpoints', async () => {
    const { fake, playlists } = setup()
    fake.on('POST', `${API}/me/playlists`, () => json(404, { error: { status: 404, message: 'Not found' } }))
    fake.on('GET', `${API}/me`, () => json(200, { id: 'eduard' }))
    fake.on('POST', `${API}/users/eduard/playlists`, () => json(201, { id: ID('p') }))
    fake.on('POST', `${API}/playlists/${ID('p')}/items`, () => json(404, { error: { status: 404, message: 'Not found' } }))
    fake.on('POST', `${API}/playlists/${ID('p')}/tracks`, () => json(201, { snapshot_id: 's' }))
    const result = await playlists.create('Game', '', [spotifySong(ID('a'), 'Song')])
    expect(result).toMatchObject({ id: ID('p'), url: `https://open.spotify.com/playlist/${ID('p')}`, added: 1 })
    expect(fake.calledWith('POST', `${API}/playlists/${ID('p')}/tracks`)).toHaveLength(1)
  })
})
