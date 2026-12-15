import { describe, expect, it, vi } from 'vitest'
import { pino } from 'pino'
import type { ClientPlaybackAdapter } from '@firstbeat/music-provider'
import type { PlaybackCommand } from '@firstbeat/shared'
import { PLAYER_NAME_MAX_LENGTH, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@firstbeat/shared'
import { CatalogService } from '../src/catalog/catalog-service'
import { ConfigError, FAST_TIMING, loadConfig } from '../src/config'
import { AppError, httpStatusFor, toApiError } from '../src/errors'
import { stripQuery } from '../src/logger'
import { PlaybackCoordinator } from '../src/playback/playback-coordinator'
import { createDefaultProviders } from '../src/providers/default-providers'
import { clientAddress, clientKey, compileTrustProxy } from '../src/security/client-ip'
import { FailedLookupThrottle } from '../src/security/lookup-throttle'
import { uniquePlayerName } from '../src/rooms/names'
import { KeyedRateLimiter } from '../src/security/ip-rate-limiter'
import { TokenBucket } from '../src/security/token-bucket'
import { generateRoomCode, generateSessionToken, hashToken } from '../src/security/tokens'
import { isSpaRoute } from '../src/http/static-files'
import { FAKE_TRACKS, createFakeCatalog, createFakeProviders, makeTrack } from './helpers/fake-providers'

const silent = pino({ level: 'silent' })

describe('config', () => {
  it('applies defaults', () => {
    const c = loadConfig({})
    expect(c.port).toBe(3001)
    expect(c.host).toBe('0.0.0.0')
    expect(c.webOrigins).toEqual(['http://localhost:5173'])
    expect(c.databaseUrl).toBeNull()
    expect(c.publicUrl).toBeNull()
    expect(c.timing).toBeUndefined()
    expect(c.trustProxy).toBe(false)
    expect(c.maxRooms).toBe(500)
  })

  it('parses explicit values and fast timers', () => {
    const c = loadConfig({
      PORT: '4000',
      WEB_ORIGIN: 'https://a.example, https://b.example/',
      PUBLIC_URL: 'https://play.example/',
      DATABASE_URL: 'postgres://u:p@localhost/db',
      FIRSTBEAT_FAST_TIMERS: '1',
      TRUST_PROXY: '2',
      LOG_LEVEL: 'debug',
      SPOTIFY_CLIENT_ID: 'abc',
      SECRET_THING: 'nope',
    })
    expect(c.port).toBe(4000)
    expect(c.webOrigins).toEqual(['https://a.example', 'https://b.example'])
    expect(c.publicUrl).toBe('https://play.example')
    expect(c.databaseUrl).toBe('postgres://u:p@localhost/db')
    expect(c.timing).toEqual(FAST_TIMING)
    expect(c.timing).not.toHaveProperty('clipDurationSec')
    expect(c.trustProxy).toBe(2)
    expect(c.logLevel).toBe('debug')
    expect(c.spotifyEnv).toEqual({ SPOTIFY_CLIENT_ID: 'abc' })
  })

  it('treats empty variables as unset and rejects invalid ones', () => {
    expect(loadConfig({ DATABASE_URL: '', PORT: '' }).databaseUrl).toBeNull()
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(ConfigError)
    expect(() => loadConfig({ WEB_ORIGIN: 'not a url' })).toThrow(ConfigError)
    expect(loadConfig({ TRUST_PROXY: '10.0.0.0/8,127.0.0.1' }).trustProxy).toEqual(['10.0.0.0/8', '127.0.0.1'])
  })

  it('rejects TRUST_PROXY=true and invalid proxy lists with a clear error (S4)', () => {
    for (const v of ['true', 'TRUE', 'yes']) {
      expect(() => loadConfig({ TRUST_PROXY: v })).toThrow(/TRUST_PROXY=true is not allowed/)
    }
    expect(() => loadConfig({ TRUST_PROXY: '10.0.0.0/8,proxy.example' })).toThrow(/TRUST_PROXY has invalid entries \(proxy\.example\)/)
    expect(() => loadConfig({ TRUST_PROXY: '10.0.0.0/33' })).toThrow(ConfigError)
    expect(loadConfig({ TRUST_PROXY: '1' }).trustProxy).toBe(1)
    expect(loadConfig({ TRUST_PROXY: '0' }).trustProxy).toBe(false)
    expect(loadConfig({ TRUST_PROXY: 'loopback, uniquelocal, fd00::/8' }).trustProxy).toEqual(['loopback', 'uniquelocal', 'fd00::/8'])
  })

  it('has per-client abuse limits (S3)', () => {
    const c = loadConfig({})
    expect(c.maxRoomsPerIp).toBe(5)
    expect(c.maxSocketsPerIp).toBe(40)
    expect(c.failedLookupsPerMinute).toBe(60)
    expect(c.unclaimedRoomTtlMs).toBe(120_000)
    const custom = loadConfig({ MAX_ROOMS_PER_IP: '50', MAX_SOCKETS_PER_IP: '200', RATE_LIMIT_FAILED_LOOKUPS_PER_MINUTE: '500' })
    expect([custom.maxRoomsPerIp, custom.maxSocketsPerIp, custom.failedLookupsPerMinute]).toEqual([50, 200, 500])
  })
})

describe('client IP (S4)', () => {
  it('groups IPv6 clients by /64 and unwraps IPv4-mapped addresses', () => {
    expect(clientKey('203.0.113.7')).toBe('203.0.113.7')
    expect(clientKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(clientKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64')
    expect(clientKey('2001:DB8:1:2::9')).toBe('2001:db8:1:2::/64')
    expect(clientKey('2001:db8:1:2::1.2.3.4')).toBe('2001:db8:1:2::/64')
    expect(clientKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
    expect(clientKey('::1')).toBe('0:0:0:0::/64')
    expect(clientKey('2001:db8:1:3::1')).not.toBe(clientKey('2001:db8:1:2::1'))
  })

  it('resolves the client address like proxy-addr', () => {
    const none = compileTrustProxy(false)
    expect(clientAddress('10.0.0.2', '1.1.1.1', none)).toBe('10.0.0.2')
    const oneHop = compileTrustProxy(1)
    expect(clientAddress('10.0.0.2', '9.9.9.9, 1.1.1.1', oneHop)).toBe('1.1.1.1')
    expect(clientAddress('10.0.0.2', undefined, oneHop)).toBe('10.0.0.2')
    const list = compileTrustProxy(['loopback', '10.0.0.0/8'])
    expect(clientAddress('::ffff:127.0.0.1', '9.9.9.9, 10.1.2.3', list)).toBe('9.9.9.9')
    expect(clientAddress('192.0.2.1', '9.9.9.9', list)).toBe('192.0.2.1')
  })
})

describe('failed lookup throttle (S3)', () => {
  it('pauses lookups after too many failures in a sliding window', () => {
    let now = 0
    const t = new FailedLookupThrottle(3, () => now, 60_000, 30_000)
    t.recordFailure()
    t.recordFailure()
    expect(t.isLocked()).toBe(false)
    now = 1_000
    t.recordFailure()
    expect(t.isLocked()).toBe(true)
    now = 31_000
    expect(t.isLocked()).toBe(false)
    now = 61_001
    t.recordFailure() // the first two fell out of the window
    expect(t.isLocked()).toBe(false)
  })
})

describe('errors', () => {
  it('maps codes to HTTP statuses and hides internal errors', () => {
    expect(httpStatusFor('ROOM_NOT_FOUND')).toBe(404)
    expect(httpStatusFor('RATE_LIMITED')).toBe(429)
    expect(toApiError(new AppError('NOT_HOST'))).toEqual({ code: 'NOT_HOST' })
    expect(toApiError(new Error('secret stack'))).toEqual({ code: 'INTERNAL' })
  })

  it('never sends a message for INTERNAL (S9)', () => {
    expect(toApiError(new AppError('INTERNAL', 'engine state dump'))).toEqual({ code: 'INTERNAL' })
    expect(toApiError(new AppError('NOT_HOST', 'safe detail'))).toEqual({ code: 'NOT_HOST', message: 'safe detail' })
  })
})

describe('tokens', () => {
  it('generates 256-bit url-safe tokens and stable hashes', () => {
    const t = generateSessionToken()
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(generateSessionToken()).not.toBe(t)
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashToken(t)).toBe(hashToken(t))
  })

  it('generates room codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateRoomCode()
      expect(code).toHaveLength(ROOM_CODE_LENGTH)
      for (const ch of code) expect(ROOM_CODE_ALPHABET).toContain(ch)
    }
  })
})

describe('rate limiting', () => {
  it('token bucket refills over time', () => {
    const b = new TokenBucket(2, 1_000, 0)
    expect(b.take(0)).toBe(true)
    expect(b.take(0)).toBe(true)
    expect(b.take(0)).toBe(false)
    expect(b.take(499)).toBe(false)
    expect(b.take(500)).toBe(true)
    expect(b.take(10_000)).toBe(true)
  })

  it('keyed limiter isolates keys', () => {
    let now = 0
    const l = new KeyedRateLimiter(1, 60_000, () => now)
    expect(l.take('a')).toBe(true)
    expect(l.take('a')).toBe(false)
    expect(l.take('b')).toBe(true)
    now = 60_000
    expect(l.take('a')).toBe(true)
  })
})

describe('names', () => {
  it('deduplicates case-insensitively and respects the max length', () => {
    expect(uniquePlayerName('Mari', [])).toBe('Mari')
    expect(uniquePlayerName('Mari', ['mari'])).toBe('Mari 2')
    expect(uniquePlayerName('Mari', ['Mari', 'Mari 2'])).toBe('Mari 3')
    const long = 'X'.repeat(PLAYER_NAME_MAX_LENGTH)
    const deduped = uniquePlayerName(long, [long])
    expect(deduped.length).toBeLessThanOrEqual(PLAYER_NAME_MAX_LENGTH)
    expect(deduped.endsWith(' 2')).toBe(true)
    // Never splits a surrogate pair.
    const emoji = '🎵'.repeat(10)
    const e2 = uniquePlayerName(emoji, [emoji])
    expect(e2).toBe(`${'🎵'.repeat(9)} 2`)
  })
})

describe('http helpers', () => {
  it('detects SPA routes', () => {
    expect(isSpaRoute('GET', '/room/ABCDE')).toBe(true)
    expect(isSpaRoute('GET', '/join/ABCDE?x=1')).toBe(true)
    expect(isSpaRoute('GET', '/api/health')).toBe(false)
    expect(isSpaRoute('GET', '/socket.io/?EIO=4')).toBe(false)
    expect(isSpaRoute('GET', '/assets/x.js')).toBe(false)
    expect(isSpaRoute('POST', '/room/ABCDE')).toBe(false)
    expect(stripQuery('/api/spotify/callback?code=secret')).toBe('/api/spotify/callback')
  })
})

describe('CatalogService', () => {
  it('resolves only offered suggestions and this DJ’s own search results', async () => {
    const catalog = createFakeCatalog()
    const service = new CatalogService(createFakeProviders({ catalog }))
    const suggestions = await service.suggest({ roomId: 'r', source: 'builtin', categoryIds: ['free'], excludeTrackIds: [] })
    expect(suggestions).toHaveLength(6)
    const s0 = suggestions[0]!
    const resolve = (candidateId: string, djId = 'dj', roundNumber = 1) =>
      service.resolveCandidate({ roomId: 'r', roundNumber, djId, candidateId, suggestions })
    expect(resolve(s0.id)?.id).toBe(s0.id)

    const target = FAKE_TRACKS[20]!
    expect(resolve(target.id)).toBeNull()
    const results = await service.search({
      roomId: 'r',
      roundNumber: 1,
      djId: 'dj',
      source: 'builtin',
      query: target.title,
      categoryIds: ['free'],
      excludeTrackIds: [],
    })
    expect(results.map((t) => t.id)).toContain(target.id)
    expect(resolve(target.id)?.id).toBe(target.id)
    expect(resolve(target.id, 'other-dj')).toBeNull()
    expect(resolve(target.id, 'dj', 2)).toBeNull()
    service.forgetRoom('r')
    expect(resolve(target.id)).toBeNull()
  })

  it('excludes played tracks from suggestions and search', async () => {
    const service = new CatalogService(createFakeProviders())
    const played = FAKE_TRACKS.slice(0, 5).map((t) => t.id)
    const s = await service.suggest({ roomId: 'r', source: 'builtin', categoryIds: ['free'], excludeTrackIds: played })
    expect(s.some((t) => played.includes(t.id))).toBe(false)
    const r = await service.search({
      roomId: 'r',
      roundNumber: 1,
      djId: 'dj',
      source: 'builtin',
      query: 'Zyxtitle',
      categoryIds: ['free'],
      excludeTrackIds: played,
    })
    expect(r.some((t) => played.includes(t.id))).toBe(false)
  })
})

describe('PlaybackCoordinator', () => {
  const track = FAKE_TRACKS[0]!
  const clip = { startMs: 30_000, durationMs: 10_000, strategy: 'fixed_offset' as const }

  function setup(
    mode: 'demo' | 'manual',
    djId = 'dj',
    connected = ['dj', 'tv', 'p1'],
    options: { demoAdapter?: ClientPlaybackAdapter; gameNumber?: () => number } = {},
  ) {
    const sent: Array<{ to: string; command: PlaybackCommand }> = []
    const reports: unknown[] = []
    const providers = createFakeProviders()
    const coordinator = new PlaybackCoordinator(
      {
        roomId: 'r',
        playbackMode: () => mode,
        currentDjId: () => djId,
        currentGameNumber: options.gameNumber ?? (() => 1),
        sendCommand: (to, command) => {
          if (!connected.includes(to)) return false
          sent.push({ to, command })
          return true
        },
        reportFromServer: (o) => reports.push(o),
      },
      options.demoAdapter ? { ...providers, demoAdapter: options.demoAdapter } : providers,
      silent,
    )
    return { coordinator, sent, reports }
  }

  /** A demo adapter that returns a new spec on every call (like the real one). */
  function countingDemoAdapter(): ClientPlaybackAdapter & { calls: number } {
    const adapter = {
      calls: 0,
      capabilities: createFakeProviders().demoAdapter.capabilities,
      buildSource: () => {
        adapter.calls++
        return { kind: 'demo' as const, spec: { seed: adapter.calls, bpm: 100, rootSemitone: 0, scale: 'major' as const, timbre: 'pluck' as const } }
      },
    }
    return adapter
  }

  const specOf = (cmd: PlaybackCommand | undefined) =>
    cmd?.action === 'prepare' && cmd.source.kind === 'demo' ? cmd.source.spec.seed : null

  it('never sends the real clip start to a demo controller (S2)', () => {
    const { coordinator, sent } = setup('demo')
    coordinator.handle({ kind: 'participant', id: 'tv' }, { commandId: 'c1', roundNumber: 1, action: 'prepare', track, clip })
    expect(sent[0]!.command).toMatchObject({ action: 'prepare', clip: { startMs: 0, durationMs: 10_000 } })
  })

  it('reuses one fresh demo spec per (game, round, track) and draws a new one otherwise (S2)', () => {
    const adapter = countingDemoAdapter()
    let game = 1
    const { coordinator, sent } = setup('demo', 'dj', ['tv', 'host'], { demoAdapter: adapter, gameNumber: () => game })
    const prepare = (commandId: string, roundNumber: number, t = track, to = 'tv') =>
      coordinator.handle({ kind: 'participant', id: to }, { commandId, roundNumber, action: 'prepare', track: t, clip })
    prepare('c1', 1)
    prepare('c2', 1, track, 'host') // re-prepare in the same round (e.g. controller changed)
    expect(specOf(sent[1]!.command)).toBe(specOf(sent[0]!.command))
    prepare('c3', 1, FAKE_TRACKS[1]!) // a different track in the same round
    expect(specOf(sent[2]!.command)).not.toBe(specOf(sent[1]!.command))
    prepare('c4', 2) // the same song in a later round sounds different
    game = 2
    prepare('c5', 2) // …and in another game
    const seeds = sent.map((s) => specOf(s.command))
    expect(new Set(seeds.slice(2)).size).toBe(3)
    expect(adapter.calls).toBe(4)
  })

  it('sends an opaque demo spec to the controller', () => {
    const { coordinator, sent } = setup('demo')
    coordinator.handle({ kind: 'participant', id: 'tv' }, { commandId: 'c1', roundNumber: 1, action: 'prepare', track, clip })
    expect(sent).toHaveLength(1)
    const cmd = sent[0]!.command
    expect(sent[0]!.to).toBe('tv')
    expect(cmd).toMatchObject({ action: 'prepare', clip: { startMs: 0, durationMs: 10_000 } })
    const json = JSON.stringify(cmd)
    expect(json).not.toContain(track.title)
    expect(json).not.toContain(track.artists[0]!)
    expect(json).not.toContain(track.id)
    coordinator.handle({ kind: 'participant', id: 'tv' }, { commandId: 'c2', roundNumber: 1, action: 'play', atServerTime: 5, fromClipMs: 0 })
    expect(sent[1]!.command).toEqual({ commandId: 'c2', roundNumber: 1, action: 'play', atServerTime: 5, fromClipMs: 0 })
  })

  it('sends manual cues only to the DJ', () => {
    const { coordinator, sent } = setup('manual')
    coordinator.handle({ kind: 'participant', id: 'p1' }, { commandId: 'c1', roundNumber: 1, action: 'prepare', track, clip })
    expect(sent).toHaveLength(0)
    coordinator.handle({ kind: 'participant', id: 'dj' }, { commandId: 'c2', roundNumber: 1, action: 'prepare', track, clip })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.command).toMatchObject({ source: { kind: 'manual', cue: { title: track.title, startMs: 30_000 } } })
  })

  it('re-sends an outstanding prepare when the controller reconnects', () => {
    const connected = ['dj']
    const { coordinator, sent } = setup('demo', 'dj', connected)
    coordinator.handle({ kind: 'participant', id: 'tv' }, { commandId: 'c1', roundNumber: 1, action: 'prepare', track, clip })
    expect(sent).toHaveLength(0)
    connected.push('tv')
    coordinator.beginConnect('tv')
    coordinator.finishConnect('tv', 1)
    expect(sent.map((s) => s.command.commandId)).toEqual(['c1'])
    // Not re-sent for another round, nor after a stop.
    coordinator.beginConnect('tv')
    coordinator.finishConnect('tv', 2)
    expect(sent).toHaveLength(1)
    coordinator.handle({ kind: 'participant', id: 'tv' }, { commandId: 'c3', roundNumber: 1, action: 'stop' })
    coordinator.beginConnect('tv')
    coordinator.finishConnect('tv', 1)
    expect(sent.map((s) => s.command.commandId)).toEqual(['c1', 'c3'])
  })

  it('reports an error for server playback when spotify is unavailable', () => {
    const { coordinator, reports } = setup('demo')
    coordinator.handle({ kind: 'server' }, { commandId: 'c1', roundNumber: 1, action: 'prepare', track, clip })
    expect(reports).toEqual([{ commandId: 'c1', roundNumber: 1, status: 'error', errorCode: 'provider_unavailable' }])
  })
})

describe('default providers (S6)', () => {
  it('keeps the server’s Spotify account when a room closes, and shares it between rooms (D-022)', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      SPOTIFY_GAMEPLAY_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: '0123456789abcdef0123456789abcdef',
      SPOTIFY_REDIRECT_URI: 'https://firstbeat.example/api/spotify/callback',
    })
    expect(config.spotifyTokenFile).toBeNull() // tests never touch ~/.firstbeat
    expect(loadConfig({ NODE_ENV: 'production', FIRSTBEAT_DATA_DIR: '/tmp/fb-data' }).spotifyTokenFile).toBe('/tmp/fb-data/spotify.json')
    const providers = createDefaultProviders(config, silent)
    const auth = providers.spotify.auth!
    const disconnect = vi.spyOn(auth, 'disconnect')
    providers.forgetRoom?.('room-1')
    expect(disconnect).not.toHaveBeenCalled()
    expect(providers.spotify.sessionKeyForRoom('room-1')).toBe(providers.spotify.accountKey())
    expect(providers.spotify.sessionKeyForRoom('room-2')).toBe(providers.spotify.accountKey())
  })
})

describe('original release years from MusicBrainz (D-015)', () => {
  const spotifyTrack = makeTrack(1, {
    id: 'spotify:4u7EnebtmKWzUH433cf5Qv',
    provider: 'spotify',
    title: 'Bohemian Rhapsody - Remastered 2011',
    artists: ['Queen'],
    originalYear: 2011,
    yearSource: 'provider_release_date',
    yearReliability: 'approximate',
  })

  it('replaces the album year of a Spotify track with the first release', async () => {
    const calls: Array<[string, readonly string[]]> = []
    const providers = {
      ...createFakeProviders(),
      originalYears: {
        originalYear: async (title: string, artists: readonly string[]) => {
          calls.push([title, artists])
          return 1975
        },
      },
    }
    const service = new CatalogService(providers)
    expect(await service.withOriginalYear(spotifyTrack)).toMatchObject({
      originalYear: 1975,
      yearSource: 'reference_database',
      yearReliability: 'reliable',
    })
    expect(calls).toEqual([['Bohemian Rhapsody - Remastered 2011', ['Queen']]])
    // Curated built-in and DJ-entered years are never touched.
    const builtin = makeTrack(2)
    expect(await service.withOriginalYear(builtin)).toBe(builtin)
    expect(calls).toHaveLength(1)
  })

  it('keeps the provider year when the lookup fails, finds nothing or is too slow', async () => {
    const make = (originalYear: () => Promise<number | null>) =>
      new CatalogService({ ...createFakeProviders(), originalYears: { originalYear } })
    expect(await make(async () => null).withOriginalYear(spotifyTrack)).toBe(spotifyTrack)
    expect(await make(() => Promise.reject(new Error('down'))).withOriginalYear(spotifyTrack)).toBe(spotifyTrack)
    const slow = make(() => new Promise((resolve) => setTimeout(() => resolve(1975), 200)))
    expect(await slow.withOriginalYear(spotifyTrack, 20)).toBe(spotifyTrack)
    expect(await new CatalogService(createFakeProviders()).withOriginalYear(spotifyTrack)).toBe(spotifyTrack)
  })

  it('is configurable and on by default', () => {
    expect(loadConfig({}).musicBrainz).toEqual({ enabled: true, userAgent: 'FIRSTBEAT/0.1 ( private hobby project )' })
    expect(loadConfig({ MUSICBRAINZ_ENABLED: 'false' }).musicBrainz.enabled).toBe(false)
  })
})

describe('local machine detection', async () => {
  const { isServerMachine, lanOrigins, localAddresses } = await import('../src/http/local-machine')
  it('recognizes loopback and this computer\'s own addresses, not other devices', () => {
    expect(isServerMachine('127.0.0.1')).toBe(true)
    expect(isServerMachine('::1')).toBe(true)
    expect(isServerMachine('::ffff:127.0.0.1')).toBe(true)
    for (const own of localAddresses()) expect(isServerMachine(own), own).toBe(true)
    expect(isServerMachine('203.0.113.77')).toBe(false) // TEST-NET-3, never a local interface
  })

  it('builds LAN origins without loopback addresses', () => {
    for (const o of lanOrigins(3001)) {
      expect(o).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:3001$/)
      expect(o).not.toContain('127.0.0.1')
    }
  })
})
