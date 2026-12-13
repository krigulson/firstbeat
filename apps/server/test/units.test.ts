import { describe, expect, it } from 'vitest'
import { pino } from 'pino'
import type { PlaybackCommand } from '@firstbeat/shared'
import { PLAYER_NAME_MAX_LENGTH, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@firstbeat/shared'
import { CatalogService } from '../src/catalog/catalog-service'
import { ConfigError, FAST_TIMING, loadConfig } from '../src/config'
import { AppError, httpStatusFor, toApiError } from '../src/errors'
import { stripQuery } from '../src/logger'
import { PlaybackCoordinator } from '../src/playback/playback-coordinator'
import { uniquePlayerName } from '../src/rooms/names'
import { KeyedRateLimiter } from '../src/security/ip-rate-limiter'
import { TokenBucket } from '../src/security/token-bucket'
import { generateRoomCode, generateSessionToken, hashToken } from '../src/security/tokens'
import { isSpaRoute } from '../src/http/static-files'
import { FAKE_TRACKS, createFakeCatalog, createFakeProviders } from './helpers/fake-providers'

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
})

describe('errors', () => {
  it('maps codes to HTTP statuses and hides internal errors', () => {
    expect(httpStatusFor('ROOM_NOT_FOUND')).toBe(404)
    expect(httpStatusFor('RATE_LIMITED')).toBe(429)
    expect(toApiError(new AppError('NOT_HOST'))).toEqual({ code: 'NOT_HOST' })
    expect(toApiError(new Error('secret stack'))).toEqual({ code: 'INTERNAL' })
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

  function setup(mode: 'demo' | 'manual', djId = 'dj', connected = ['dj', 'tv', 'p1']) {
    const sent: Array<{ to: string; command: PlaybackCommand }> = []
    const reports: unknown[] = []
    const coordinator = new PlaybackCoordinator(
      {
        roomId: 'r',
        playbackMode: () => mode,
        currentDjId: () => djId,
        sendCommand: (to, command) => {
          if (!connected.includes(to)) return false
          sent.push({ to, command })
          return true
        },
        reportFromServer: (o) => reports.push(o),
      },
      createFakeProviders(),
      silent,
    )
    return { coordinator, sent, reports }
  }

  it('sends an opaque demo spec to the controller', () => {
    const { coordinator, sent } = setup('demo')
    coordinator.handle({ kind: 'participant', id: 'tv' }, { commandId: 'c1', roundNumber: 1, action: 'prepare', track, clip })
    expect(sent).toHaveLength(1)
    const cmd = sent[0]!.command
    expect(sent[0]!.to).toBe('tv')
    expect(cmd).toMatchObject({ action: 'prepare', clip: { startMs: 30_000, durationMs: 10_000 } })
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
