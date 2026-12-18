import { describe, expect, it } from 'vitest'
import {
  InMemorySpotifyTokenStore,
  SPOTIFY_CONNECT_SCOPES,
  SPOTIFY_POLICY_NOTE,
  SpotifyGameplayDisabledError,
  SpotifyNotConfiguredError,
  createSpotifyAuthProvider,
  createSpotifyCatalog,
  createSpotifyPlaybackProvider,
  loadSpotifyConfig,
  spotifyAvailability,
} from '../src'
import { CLIENT_ID, FakeFetch, REDIRECT_URI, enabledConfig, staticTokens } from './helpers'

describe('loadSpotifyConfig', () => {
  it('is disabled and unconfigured by default', () => {
    const config = loadSpotifyConfig({})
    expect(config).toEqual({
      clientId: null,
      redirectUri: null,
      scopes: SPOTIFY_CONNECT_SCOPES,
      deviceName: null,
      gameplayEnabled: false,
      configured: false,
      problems: [],
    })
  })

  it('reads an optional preferred device name', () => {
    expect(loadSpotifyConfig({ SPOTIFY_DEVICE_NAME: '  MacBook Pro ' }).deviceName).toBe('MacBook Pro')
    expect(loadSpotifyConfig({ SPOTIFY_DEVICE_NAME: '  ' }).deviceName).toBeNull()
  })

  it('enables gameplay only for the exact string "true"', () => {
    for (const value of ['TRUE', '1', 'yes', 'True', ' true', undefined]) {
      expect(loadSpotifyConfig({ SPOTIFY_GAMEPLAY_ENABLED: value }).gameplayEnabled).toBe(false)
    }
    expect(loadSpotifyConfig({ SPOTIFY_GAMEPLAY_ENABLED: 'true' }).gameplayEnabled).toBe(true)
  })

  it('requests Spotify Connect control, reading own playlists and creating private ones, nothing more', () => {
    expect([...loadSpotifyConfig({}).scopes]).toEqual([
      'user-read-playback-state',
      'user-modify-playback-state',
      'playlist-read-private',
      'playlist-read-collaborative',
      'playlist-modify-private',
    ])
  })

  it('accepts a valid client id and https or loopback redirect URIs', () => {
    expect(enabledConfig()).toMatchObject({
      clientId: CLIENT_ID,
      redirectUri: REDIRECT_URI,
      configured: true,
      problems: [],
    })
    for (const uri of [
      'http://127.0.0.1:3001/cb',
      'http://[::1]:3001/cb',
      'http://localhost:3001/cb',
    ]) {
      expect(
        loadSpotifyConfig({ SPOTIFY_CLIENT_ID: CLIENT_ID, SPOTIFY_REDIRECT_URI: uri }).configured,
      ).toBe(true)
    }
  })

  it('rejects insecure or malformed redirect URIs and bad client ids', () => {
    for (const uri of [
      'http://firstbeat.example/cb',
      'not a url',
      'https://x.example/cb#frag',
      'ftp://x/cb',
    ]) {
      const c = loadSpotifyConfig({ SPOTIFY_CLIENT_ID: CLIENT_ID, SPOTIFY_REDIRECT_URI: uri })
      expect(c.configured, uri).toBe(false)
      expect(c.problems.length, uri).toBeGreaterThan(0)
    }
    const bad = loadSpotifyConfig({ SPOTIFY_CLIENT_ID: 'x y', SPOTIFY_REDIRECT_URI: REDIRECT_URI })
    expect(bad.configured).toBe(false)
    expect(bad.clientId).toBeNull()
  })

  it('never keeps a client secret and flags it as a problem', () => {
    const c = loadSpotifyConfig({
      SPOTIFY_CLIENT_ID: CLIENT_ID,
      SPOTIFY_REDIRECT_URI: REDIRECT_URI,
      SPOTIFY_CLIENT_SECRET: 'super-secret-value',
    })
    expect(JSON.stringify(c)).not.toContain('super-secret-value')
    expect(c.problems.join(' ')).toMatch(/SPOTIFY_CLIENT_SECRET/)
  })
})

describe('spotifyAvailability', () => {
  it('is policy_restricted unless gameplay is enabled, even when configured', () => {
    const c = loadSpotifyConfig({
      SPOTIFY_CLIENT_ID: CLIENT_ID,
      SPOTIFY_REDIRECT_URI: REDIRECT_URI,
    })
    expect(spotifyAvailability(c)).toMatchObject({ available: false, reason: 'policy_restricted' })
    expect(spotifyAvailability(loadSpotifyConfig({}))).toMatchObject({
      reason: 'policy_restricted',
    })
  })

  it('is not_configured when enabled without credentials', () => {
    expect(
      spotifyAvailability(loadSpotifyConfig({ SPOTIFY_GAMEPLAY_ENABLED: 'true' })),
    ).toMatchObject({
      available: false,
      reason: 'not_configured',
    })
  })

  it('is available only when enabled and configured', () => {
    expect(spotifyAvailability(enabledConfig())).toEqual({ available: true })
  })
})

describe('SPOTIFY_POLICY_NOTE', () => {
  it('quotes the games clause and points to the feasibility doc', () => {
    expect(SPOTIFY_POLICY_NOTE).toContain('"Do not create a game, including trivia quizzes."')
    expect(SPOTIFY_POLICY_NOTE).toContain('docs/SPOTIFY_FEASIBILITY.md')
  })
})

describe('gate: every factory refuses to operate while disabled', () => {
  const configured = loadSpotifyConfig({
    SPOTIFY_CLIENT_ID: CLIENT_ID,
    SPOTIFY_REDIRECT_URI: REDIRECT_URI,
  })
  const unconfigured = loadSpotifyConfig({ SPOTIFY_GAMEPLAY_ENABLED: 'true' })

  it('auth provider', () => {
    const fake = new FakeFetch()
    const deps = { tokenStore: new InMemorySpotifyTokenStore(), fetch: fake.fetch }
    expect(() => createSpotifyAuthProvider(configured, deps)).toThrow(SpotifyGameplayDisabledError)
    expect(() => createSpotifyAuthProvider(unconfigured, deps)).toThrow(SpotifyNotConfiguredError)
    expect(fake.calls).toHaveLength(0)
  })

  it('catalog', () => {
    const fake = new FakeFetch()
    expect(() =>
      createSpotifyCatalog({ config: configured, tokens: staticTokens('t'), fetch: fake.fetch }),
    ).toThrow(SpotifyGameplayDisabledError)
    expect(() =>
      createSpotifyCatalog({ config: unconfigured, tokens: staticTokens('t'), fetch: fake.fetch }),
    ).toThrow(SpotifyNotConfiguredError)
    expect(fake.calls).toHaveLength(0)
  })

  it('playback', () => {
    const fake = new FakeFetch()
    const deps = { tokensForRoom: () => staticTokens('t'), fetch: fake.fetch }
    expect(() => createSpotifyPlaybackProvider({ ...deps, config: configured })).toThrow(
      SpotifyGameplayDisabledError,
    )
    expect(() => createSpotifyPlaybackProvider({ ...deps, config: unconfigured })).toThrow(
      SpotifyNotConfiguredError,
    )
    expect(fake.calls).toHaveLength(0)
  })
})
