/**
 * Regression tests for the game-logic and security review findings (server side). They run against
 * a real server (Fastify + Socket.IO) with the minimal FakeEngine, so they do not depend on the real
 * game engine.
 */
import { Writable } from 'node:stream'
import { pino } from 'pino'
import { afterEach, describe, expect, it } from 'vitest'
import { io as ioClient } from 'socket.io-client'
import type { EngineCommand } from '@firstbeat/game-engine'
import type { ApiError, SessionResponse } from '@firstbeat/shared'
import { MAX_SPECTATORS_PER_ROOM, RATE_LIMITS } from '@firstbeat/shared'
import { InMemoryRoomRepository } from '../src/persistence/in-memory-repository'
import { createFakeEngineFactory, type FakeEngine } from './helpers/fake-engine'
import { FAKE_TRACKS, createFakeEnabledSpotifyGate, createFakeProviders } from './helpers/fake-providers'
import { ManualClock } from './helpers/manual-clock'
import {
  TestClient,
  api,
  avatar,
  createRoom,
  joinRoom,
  sleep,
  spectate,
  startTestServer,
  testConfig,
  until,
  type TestServer,
} from './helpers/test-server'

const servers: TestServer[] = []
const clients: TestClient[] = []

afterEach(async () => {
  for (const c of clients.splice(0)) c.close()
  for (const s of servers.splice(0)) await s.close()
})

async function start(options: Parameters<typeof startTestServer>[0] = {}, config = testConfig()) {
  const engineFactory = createFakeEngineFactory()
  const providers = createFakeProviders()
  const s = await startTestServer({ engineFactory, providers, ...options }, config)
  servers.push(s)
  return { ...s, engineFactory: (options.engineFactory as typeof engineFactory | undefined) ?? engineFactory }
}

async function connect(url: string, session: SessionResponse) {
  const c = await TestClient.connect(url, session)
  clients.push(c)
  return c
}

function connectError(url: string, auth: Record<string, unknown>): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, { auth, transports: ['websocket'], forceNew: true, reconnection: false })
    socket.once('connect', () => {
      socket.disconnect()
      reject(new Error('unexpectedly connected'))
    })
    socket.once('connect_error', (err) => {
      socket.disconnect()
      resolve(err.message)
    })
  })
}

/** A pino logger that keeps every JSON line (for asserting on logs). */
function captureLogger(level: 'debug' | 'error' = 'debug') {
  const lines: Array<Record<string, unknown>> = []
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      for (const line of chunk.toString().split('\n')) if (line.trim()) lines.push(JSON.parse(line) as Record<string, unknown>)
      cb()
    },
  })
  return { logger: pino({ level }, sink), lines }
}

function engineOf(s: Awaited<ReturnType<typeof start>>, code: string): FakeEngine {
  const room = s.server.registry.getByCode(code)!
  return s.engineFactory.engines.get(room.roomId)!
}

function commandsOf<T extends EngineCommand['type']>(engine: FakeEngine, type: T): Array<Extract<EngineCommand, { type: T }>> {
  return engine.commands.filter((c): c is Extract<EngineCommand, { type: T }> => c.type === type)
}

// ─────────────────────────── game logic ───────────────────────────

describe('Restart recovery (finding 1)', () => {
  it('sends RECOVER_AFTER_RESTART first, without ticking through deadlines that elapsed during the downtime', async () => {
    const clock = new ManualClock()
    const repository = new InMemoryRoomRepository()
    const engineFactory = createFakeEngineFactory()
    const first = await start({ clock, repository, engineFactory })
    const host = await createRoom(first.url, 'Host')
    await joinRoom(first.url, host.code, 'Bob')
    const h = await connect(first.url, host)
    const room = first.server.registry.getByCode(host.code)!
    const engine = engineFactory.engines.get(room.roomId)!
    engine.openBuzzWindow('w1')
    engine.setDeadline(clock.now() + 5_000)
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' }) // arms the timer
    await h.waitForState((s) => s.players[0]?.connected === true, 'host online')
    await room.persistNow()
    h.close()
    await first.close()
    servers.splice(servers.indexOf(first), 1)

    // A 10-minute outage: the restarted process has a clock far past every persisted deadline.
    const later = new ManualClock(clock.now() + 10 * 60_000)
    const second = await start({ clock: later, repository, engineFactory })
    const restoredRoom = second.server.registry.getByCode(host.code)!
    const restored = engineFactory.engines.get(restoredRoom.roomId)!
    expect(restored).not.toBe(engine)
    expect(restored.calls[0]).toMatchObject({ kind: 'handle', type: 'RECOVER_AFTER_RESTART', phase: 'LISTENING' })
    const recoverAt = restored.calls.findIndex((c) => c.type === 'RECOVER_AFTER_RESTART')
    expect(restored.calls.slice(0, recoverAt)).toEqual([])
    expect(restored.commands.filter((c) => c.type === 'PLAYER_CONNECTION')).toEqual([])
    expect(restored.phase).toBe('RECOVERING')
    // The elapsed deadline was discarded by the engine, so nothing fires later either.
    later.advance(60_000)
    expect(restored.calls.some((c) => c.kind === 'tick' && c.phase !== 'RECOVERING')).toBe(false)
    expect(restored.phase).toBe('RECOVERING')
  })
})

describe('Restart recovery refused (finding 1)', () => {
  it('discards a restored room whose engine refuses RECOVER_AFTER_RESTART instead of keeping it half-alive', async () => {
    const repository = new InMemoryRoomRepository()
    const engineFactory = createFakeEngineFactory()
    const first = await start({ repository, engineFactory })
    const dead = await createRoom(first.url, 'Host')
    const alive = await createRoom(first.url, 'Other')
    const deadRoom = first.server.registry.getByCode(dead.code)!
    engineFactory.engines.get(deadRoom.roomId)!.setPhase('ABORTED')
    await deadRoom.persistNow()
    await first.close()
    servers.splice(servers.indexOf(first), 1)

    const second = await start({ repository, engineFactory })
    expect(second.server.registry.getByCode(dead.code)).toBeNull()
    expect(second.server.registry.all().map((r) => r.code)).toEqual([alive.code])
    expect((await repository.loadRooms()).map((r) => r.code)).toEqual([alive.code])
    expect(await connectError(second.url, { token: dead.token })).toBe('UNAUTHORIZED')
  })
})

describe('Deadline boundary (finding 11)', () => {
  it('lets a command that arrives exactly at a deadline reach the engine before the deadline is ticked', async () => {
    const clock = new ManualClock()
    const s = await start({ clock })
    const host = await createRoom(s.url, 'Host')
    const bob = await joinRoom(s.url, host.code, 'Bob')
    const room = s.server.registry.getByCode(host.code)!
    const engine = engineOf(s, host.code)
    engine.openBuzzWindow('w1')
    // Not re-armed: the timer cannot fire first, the command alone decides.
    engine.setDeadline(clock.now() + 5_000)
    clock.advance(5_000)
    engine.calls.length = 0
    expect(room.buzz(bob.participantId, 'w1', 'b1')).toEqual({ accepted: true, winnerId: bob.participantId })
    expect(engine.calls[0]).toMatchObject({ kind: 'handle', type: 'BUZZ', phase: 'LISTENING' })
    expect(engine.calls.some((c) => c.kind === 'tick')).toBe(false)
    // The timer still fires at the deadline right after.
    clock.advance(0)
    expect(engine.calls.at(-1)).toMatchObject({ kind: 'tick' })
    expect(engine.phase).toBe('TRACK_REVEAL')
  })

  it('still settles deadlines that are strictly in the past before handling a command', async () => {
    const clock = new ManualClock()
    const s = await start({ clock })
    const host = await createRoom(s.url, 'Host')
    const bob = await joinRoom(s.url, host.code, 'Bob')
    const room = s.server.registry.getByCode(host.code)!
    const engine = engineOf(s, host.code)
    engine.openBuzzWindow('w1')
    engine.setDeadline(clock.now() + 5_000)
    clock.advance(5_001)
    engine.calls.length = 0
    room.buzz(bob.participantId, 'w1', 'b1')
    expect(engine.calls[0]).toMatchObject({ kind: 'tick' })
    expect(engine.calls[1]).toMatchObject({ kind: 'handle', type: 'BUZZ', phase: 'TRACK_REVEAL' })
  })
})

describe('Buzz acks per window (finding 8)', () => {
  it('answers stale-window and re-sent presses from the engine outcome of that window', async () => {
    const s = await start()
    const host = await createRoom(s.url, 'Host')
    const sa = await joinRoom(s.url, host.code, 'A')
    const sb = await joinRoom(s.url, host.code, 'B')
    const sc = await joinRoom(s.url, host.code, 'C')
    const [a, b, c] = await Promise.all([sa, sb, sc].map((x) => connect(s.url, x)))
    const engine = engineOf(s, host.code)

    engine.openBuzzWindow('w1')
    expect(await a!.request('buzz', { windowId: 'w1', buzzId: 'a-1' })).toEqual({
      ok: true,
      data: { accepted: true, winnerId: sa.participantId },
    })
    // A steal window replaces window 1.
    engine.openBuzzWindow('w2', 'STEAL')
    // A NEW press for window 1 during the steal: not accepted (window 1's winner is named).
    expect(await a!.request('buzz', { windowId: 'w1', buzzId: 'a-2' })).toEqual({
      ok: true,
      data: { accepted: false, winnerId: sa.participantId },
    })

    expect(await b!.request('buzz', { windowId: 'w2', buzzId: 'b-1' })).toEqual({
      ok: true,
      data: { accepted: true, winnerId: sb.participantId },
    })
    // Re-sent original press: still window 1's outcome (A won it), even though B holds the steal.
    expect(await a!.request('buzz', { windowId: 'w1', buzzId: 'a-1' })).toEqual({
      ok: true,
      data: { accepted: true, winnerId: sa.participantId },
    })
    // A late press for the steal window learns the steal winner.
    expect(await c!.request('buzz', { windowId: 'w2', buzzId: 'c-1' })).toEqual({
      ok: true,
      data: { accepted: false, winnerId: sb.participantId },
    })
  })
})

describe('Async catalog replies (finding 9)', () => {
  it('echoes the request id into SET_SUGGESTIONS, SELECT_TRACK and system SKIP_ROUND, and logs stale replies', async () => {
    const { logger, lines } = captureLogger('debug')
    const s = await start({ logger })
    const host = await createRoom(s.url, 'Host')
    const room = s.server.registry.getByCode(host.code)!
    const engine = engineOf(s, host.code)
    const base = { gameNumber: 0, roundNumber: 1, djId: host.participantId, categoryIds: ['free' as const] }

    engine.pendingRequestIds.add('rq-sugg')
    engine.queuedEffects.push({ type: 'REQUEST_SUGGESTIONS', requestId: 'rq-sugg', ...base, excludeTrackIds: [] })
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' })
    await until(() => commandsOf(engine, 'SET_SUGGESTIONS').length === 1, 2_000, 'suggestions reply')
    expect(commandsOf(engine, 'SET_SUGGESTIONS')[0]).toMatchObject({ requestId: 'rq-sugg', roundNumber: 1, status: 'ready' })
    expect(engine.pendingRequestIds.has('rq-sugg')).toBe(false)

    engine.pendingRequestIds.add('rq-auto')
    engine.queuedEffects.push({ type: 'REQUEST_AUTO_TRACK', requestId: 'rq-auto', ...base, excludeTrackIds: [] })
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' })
    await until(() => commandsOf(engine, 'SELECT_TRACK').length === 1, 2_000, 'auto track reply')
    expect(commandsOf(engine, 'SELECT_TRACK')[0]).toMatchObject({ requestId: 'rq-auto', by: host.participantId, roundNumber: 1 })

    // Nothing left to pick → system skip, correlated with the request.
    engine.pendingRequestIds.add('rq-none')
    engine.queuedEffects.push({
      type: 'REQUEST_AUTO_TRACK',
      requestId: 'rq-none',
      ...base,
      excludeTrackIds: FAKE_TRACKS.map((t) => t.id),
    })
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' })
    await until(() => commandsOf(engine, 'SKIP_ROUND').length === 1, 2_000, 'system skip')
    expect(commandsOf(engine, 'SKIP_ROUND')[0]).toEqual({ type: 'SKIP_ROUND', by: 'system', requestId: 'rq-none' })
    expect(engine.pendingRequestIds.size).toBe(0)

    // A reply the engine no longer waits for is rejected as STALE and logged (not silently dropped).
    engine.queuedEffects.push({ type: 'REQUEST_SUGGESTIONS', requestId: 'rq-stale', ...base, excludeTrackIds: [] })
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' })
    await until(
      () => lines.find((l) => l['requestId'] === 'rq-stale' && l['code'] === 'STALE' && l['level'] === 20),
      2_000,
      'stale reply logged at debug',
    )

    // A request from an earlier game is not answered at all.
    engine.pendingRequestIds.add('rq-old-game')
    engine.queuedEffects.push({ type: 'REQUEST_SUGGESTIONS', requestId: 'rq-old-game', ...base, gameNumber: 7, excludeTrackIds: [] })
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' })
    await until(() => lines.find((l) => l['requestId'] === 'rq-old-game'), 2_000, 'old game reply logged')
    expect(commandsOf(engine, 'SET_SUGGESTIONS').some((c) => c.requestId === 'rq-old-game')).toBe(false)
  })
})

// ─────────────────────────── security ───────────────────────────

describe('Buzz spam while paused (S1)', () => {
  it('applies the per-socket buzz budget whatever the phase', async () => {
    const s = await start()
    const host = await createRoom(s.url)
    const c = await connect(s.url, host)
    engineOf(s, host.code).setPhase('PAUSED')
    const acks = await Promise.all(
      Array.from({ length: RATE_LIMITS.buzzPerSecond + 4 }, (_, i) => c.request('buzz', { windowId: 'w1', buzzId: `b${i}` })),
    )
    expect(acks.filter((a) => !a.ok && a.error.code === 'RATE_LIMITED')).toHaveLength(4)
  })
})

describe('Internal errors (S9)', () => {
  it('never sends INTERNAL details to clients and logs them server-side', async () => {
    const { logger, lines } = captureLogger('debug')
    const s = await start({ logger })
    const host = await createRoom(s.url)
    const c = await connect(s.url, host)
    const engine = engineOf(s, host.code)

    engine.failNext = { code: 'INTERNAL', message: 'secret engine detail' }
    const res = await c.request('room:setPlaybackController', { participantId: host.participantId })
    expect(res).toEqual({ ok: false, error: { code: 'INTERNAL' } })

    engine.failNext = { code: 'INTERNAL', message: 'another secret detail' }
    const join = await api<{ error: ApiError }>(s.url, `/api/rooms/${host.code}/join`, {
      body: { profile: { name: 'X', avatar: avatar() } },
    })
    expect(join.status).toBe(500)
    expect(join.body).toEqual({ error: { code: 'INTERNAL' } })

    const logged = JSON.stringify(lines.filter((l) => (l['level'] as number) >= 50))
    expect(logged).toContain('secret engine detail')
    expect(logged).toContain('another secret detail')
    expect(logged).not.toContain(host.token)
  })
})

describe('Room capacity abuse (S3)', () => {
  it('caps concurrently open rooms per client IP', async () => {
    const s = await start({}, testConfig({ maxRoomsPerIp: 2 }))
    await createRoom(s.url)
    const second = await createRoom(s.url)
    const res = await api<{ error: ApiError }>(s.url, '/api/rooms', { body: { profile: { name: 'A', avatar: avatar() } } })
    expect(res.status).toBe(429)
    expect(res.body.error.code).toBe('RATE_LIMITED')
    s.server.registry.getByCode(second.code)!.close()
    await createRoom(s.url)
  })

  it('closes rooms that never had a socket attached after a short TTL', async () => {
    const clock = new ManualClock()
    const s = await start({ clock })
    const abandoned = await createRoom(s.url)
    const used = await createRoom(s.url)
    const left = await createRoom(s.url)
    await connect(s.url, used)
    const leaver = await connect(s.url, left)
    leaver.close()
    const leftRoom = s.server.registry.getByCode(left.code)!
    await until(() => leftRoom.connectionCount === 0, 2_000, 'leaver detached')
    clock.advance(2 * 60_000)
    s.server.registry.sweep(clock.now())
    expect(s.server.registry.getByCode(abandoned.code)).toBeNull()
    expect(s.server.registry.getByCode(used.code)).not.toBeNull()
    // A room that was used keeps the normal empty-room TTL.
    expect(s.server.registry.getByCode(left.code)).not.toBeNull()
  })

  it('caps concurrent sockets per client IP', async () => {
    const s = await start({}, testConfig({ maxSocketsPerIp: 3 }))
    const host = await createRoom(s.url)
    const sessions = [host]
    for (let i = 0; i < 3; i++) sessions.push(await joinRoom(s.url, host.code, `P${i}`))
    const open = [await connect(s.url, sessions[0]!), await connect(s.url, sessions[1]!), await connect(s.url, sessions[2]!)]
    expect(await connectError(s.url, { token: sessions[3]!.token })).toBe('RATE_LIMITED')
    open[0]!.close()
    await until(() => s.server.registry.getByCode(host.code)!.connectionCount === 2, 2_000, 'socket released')
    await connect(s.url, sessions[3]!)
  })

  it('throttles room lookups for everyone after too many failed codes, except for resume tokens', async () => {
    const clock = new ManualClock()
    const s = await start({ clock }, testConfig({ failedLookupsPerMinute: 3 }))
    const host = await createRoom(s.url)
    const bob = await joinRoom(s.url, host.code, 'Bob')
    for (const code of ['ZZZZZ', 'YYYYY', 'XXXXX']) {
      const miss = await api<{ error: ApiError }>(s.url, `/api/rooms/${code}/join`, { body: { profile: { name: 'X', avatar: avatar() } } })
      expect(miss.status).toBe(404)
    }
    // Even a valid code is refused while the lookup throttle is engaged…
    const locked = await api<{ error: ApiError }>(s.url, `/api/rooms/${host.code}/join`, {
      body: { profile: { name: 'Eve', avatar: avatar() } },
    })
    expect(locked.status).toBe(429)
    expect(locked.body.error.code).toBe('RATE_LIMITED')
    const lockedSpectate = await api<{ error: ApiError }>(s.url, `/api/rooms/${host.code}/spectate`, { body: {} })
    expect(lockedSpectate.status).toBe(429)
    // …but an existing member resuming with its token is not guessing.
    const resumed = await joinRoom(s.url, host.code, 'Bob', bob.token)
    expect(resumed.participantId).toBe(bob.participantId)
    clock.advance(61_000)
    const fresh = await joinRoom(s.url, host.code, 'Eve')
    expect(fresh.role).toBe('player')
  })

  it('does not expose the live room count in the health check', async () => {
    const s = await start()
    await createRoom(s.url)
    const health = await api<Record<string, unknown>>(s.url, '/api/health')
    expect(health.status).toBe(200)
    expect(health.body).not.toHaveProperty('rooms')
  })
})

describe('Client IP handling (S4)', () => {
  it('ignores X-Forwarded-For unless a proxy is trusted', async () => {
    const s = await start({ roomEntryPerMinute: 2 })
    for (const ip of ['203.0.113.1', '203.0.113.2']) {
      const ok = await api(s.url, '/api/rooms', {
        body: { profile: { name: 'A', avatar: avatar() } },
        headers: { 'x-forwarded-for': ip },
      })
      expect(ok.status).toBe(201)
    }
    const spoofed = await api(s.url, '/api/rooms', {
      body: { profile: { name: 'A', avatar: avatar() } },
      headers: { 'x-forwarded-for': '203.0.113.3' },
    })
    expect(spoofed.status).toBe(429)
  })

  it('buckets IPv6 clients by /64 behind a trusted proxy', async () => {
    const s = await start({ roomEntryPerMinute: 2 }, testConfig({ trustProxy: 1 }))
    const create = (ip: string) =>
      api(s.url, '/api/rooms', { body: { profile: { name: 'A', avatar: avatar() } }, headers: { 'x-forwarded-for': ip } })
    expect((await create('2001:db8:1:2::1')).status).toBe(201)
    expect((await create('2001:db8:1:2:aaaa::2')).status).toBe(201)
    expect((await create('2001:db8:1:2:ffff:ffff:ffff:ffff')).status).toBe(429)
    expect((await create('2001:db8:1:3::1')).status).toBe(201)
  })
})

describe('Spotify OAuth browser binding (S5)', () => {
  it('binds the OAuth state to an HttpOnly cookie of the initiating browser', async () => {
    const spotify = createFakeEnabledSpotifyGate()
    const s = await start({ providers: createFakeProviders({ spotify }) })
    const host = await createRoom(s.url)
    const authorize = () =>
      api<{ authorizeUrl: string }>(s.url, '/api/spotify/authorize', {
        method: 'POST',
        headers: { authorization: `Bearer ${host.token}` },
      })

    const first = await authorize()
    expect(first.status).toBe(200)
    const setCookie = first.headers.get('set-cookie') ?? ''
    expect(setCookie).toMatch(/^fb_spotify_oauth=/)
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/SameSite=Lax/i)
    expect(setCookie).toMatch(/Path=\/api\/spotify\/callback/i)
    expect(setCookie).not.toMatch(/Secure/i) // plain HTTP
    const state = new URL(first.body.authorizeUrl).searchParams.get('state')!

    // Another browser (no cookie, or someone else's) cannot complete this authorization.
    const noCookie = await api(s.url, `/api/spotify/callback?code=abc&state=${state}`)
    expect(noCookie.status).toBe(302)
    expect(noCookie.headers.get('location')).toContain('/spotify/error')
    const wrongCookie = await api(s.url, `/api/spotify/callback?code=abc&state=${state}`, {
      headers: { cookie: 'fb_spotify_oauth=state-999' },
    })
    expect(wrongCookie.headers.get('location')).toContain('/spotify/error')
    expect(spotify.connected.size).toBe(0)

    const cookie = setCookie.split(';')[0]!
    const ok = await api(s.url, `/api/spotify/callback?code=abc&state=${state}`, { headers: { cookie } })
    expect(ok.status).toBe(302)
    expect(ok.headers.get('location')).toContain(`/spotify/connected?room=${host.code}`)
    expect(ok.headers.get('set-cookie')).toMatch(/fb_spotify_oauth=;.*Max-Age=0/i)
    expect(spotify.connected.size).toBe(1)
  })

  it('marks the binding cookie Secure on HTTPS (behind a trusted proxy)', async () => {
    const spotify = createFakeEnabledSpotifyGate()
    const s = await start({ providers: createFakeProviders({ spotify }) }, testConfig({ trustProxy: 1 }))
    const host = await createRoom(s.url)
    const res = await api(s.url, '/api/spotify/authorize', {
      method: 'POST',
      headers: { authorization: `Bearer ${host.token}`, 'x-forwarded-proto': 'https' },
    })
    expect(res.headers.get('set-cookie')).toMatch(/; Secure/i)
  })
})

describe('Server info (LAN addresses for join links)', () => {
  it('lists LAN origins with the real port, or PUBLIC_URL', async () => {
    const s = await start()
    const port = new URL(s.url).port
    const info = await api<{ lanOrigins: string[] }>(s.url, '/api/server-info')
    expect(info.status).toBe(200)
    for (const o of info.body.lanOrigins) expect(o).toMatch(new RegExp(`^http://\\d+\\.\\d+\\.\\d+\\.\\d+:${port}$`))
    const pub = await start({}, testConfig({ publicUrl: 'https://firstbeat.example' }))
    expect((await api<{ lanOrigins: string[] }>(pub.url, '/api/server-info')).body.lanOrigins).toEqual(['https://firstbeat.example'])
  })
})

describe('Spotify connect links (D-014)', () => {
  it('lets the host open a one-time link in another browser that starts the OAuth flow there', async () => {
    const spotify = createFakeEnabledSpotifyGate()
    const s = await start({ providers: createFakeProviders({ spotify }) })
    const host = await createRoom(s.url)
    const guest = await joinRoom(s.url, host.code, 'Guest')
    const link = (token: string) =>
      api<{ url: string; code: string; expiresAt: number; error?: ApiError }>(s.url, '/api/spotify/link', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      })

    const denied = await link(guest.token)
    expect(denied.status).toBe(403)
    expect(denied.body.error?.code).toBe('NOT_HOST')

    const issued = await link(host.token)
    expect(issued.status).toBe(200)
    expect(issued.body.code).toMatch(/^[A-Z0-9]{8}$/)
    const path = new URL(issued.body.url).pathname
    // Short form shown to people; under /api/ so the PWA service worker never answers it (regression).
    expect(path).toBe(`/api/sp/${issued.body.code}`)
    // Test clients connect from 127.0.0.1, i.e. from the server computer itself.
    expect((issued.body as unknown as { sameDevice: boolean }).sameDevice).toBe(true)

    // Opening the link (no bearer token, just a browser) starts the PKCE flow for the host's room.
    // The long form keeps working; codes are case/dash tolerant.
    const opened = await api(s.url, `/api/spotify/start/${issued.body.code.slice(0, 4)}-${issued.body.code.slice(4).toLowerCase()}`)
    expect(opened.status).toBe(302)
    expect(opened.headers.get('location')).toMatch(/^https:\/\/accounts\.spotify\.com\/authorize\?state=/)
    const cookie = (opened.headers.get('set-cookie') ?? '').split(';')[0]!
    expect(cookie).toMatch(/^fb_spotify_oauth=state-/)

    // Single use.
    const again = await api(s.url, path)
    expect(again.status).toBe(302)
    expect(again.headers.get('location')).toMatch(/\/spotify\/expired$/)
    const bogus = await api(s.url, '/api/spotify/start/AAAAAAAA')
    expect(bogus.headers.get('location')).toMatch(/\/spotify\/expired$/)

    const state = new URL(opened.headers.get('location')!).searchParams.get('state')!
    const done = await api(s.url, `/api/spotify/callback?code=abc&state=${state}`, { headers: { cookie } })
    expect(done.headers.get('location')).toMatch(new RegExp(`/spotify/connected\\?room=${host.code}$`))
    expect(spotify.connected.size).toBe(1)

    // Status: everyone in the room sees "connected"; only the host sees the device.
    const status = (token: string) =>
      api<{ connected: boolean; device: unknown }>(s.url, '/api/spotify/status', {
        headers: { authorization: `Bearer ${token}` },
      })
    expect((await status(host.token)).body).toMatchObject({
      connected: true,
      device: { status: 'ok', name: 'Test Speaker' },
    })
    expect((await status(guest.token)).body).toMatchObject({ connected: true, device: null })
  })

  it('lets the host list the account\'s Spotify devices and pick where the room plays', async () => {
    const spotify = createFakeEnabledSpotifyGate()
    const s = await start({ providers: createFakeProviders({ spotify }) })
    const host = await createRoom(s.url)
    const guest = await joinRoom(s.url, host.code, 'Guest')
    const as = (token: string) => ({ authorization: `Bearer ${token}` })
    spotify.connected.add(`room:${host.roomId}`)

    const listed = await api<{ status: string; picked: boolean; devices: Array<{ id: string; chosen: boolean }> }>(s.url, '/api/spotify/devices', { headers: as(host.token) })
    expect(listed.body.status).toBe('ok')
    expect(listed.body.picked).toBe(false)
    expect(listed.body.devices.find((d) => d.chosen)?.id).toBe('dev-speaker')
    expect((await api(s.url, '/api/spotify/devices', { headers: as(guest.token) })).status).toBe(403)

    expect((await api(s.url, '/api/spotify/device', { headers: as(guest.token), body: { deviceId: 'dev-tv' } })).status).toBe(403)
    expect((await api(s.url, '/api/spotify/device', { headers: as(host.token), body: { deviceId: 'dev-tv' } })).body).toEqual({ ok: true })
    const after = await api<{ picked: boolean; devices: Array<{ id: string; chosen: boolean }> }>(s.url, '/api/spotify/devices', { headers: as(host.token) })
    expect(after.body.picked).toBe(true)
    expect(after.body.devices.find((d) => d.chosen)?.id).toBe('dev-tv')
    const status = await api<{ device: { name: string } }>(s.url, '/api/spotify/status', { headers: as(host.token) })
    expect(status.body.device.name).toBe('LG TV')
    // Back to automatic.
    await api(s.url, '/api/spotify/device', { headers: as(host.token), body: { deviceId: null } })
    expect((await api<{ picked: boolean }>(s.url, '/api/spotify/devices', { headers: as(host.token) })).body.picked).toBe(false)
    expect((await api(s.url, '/api/spotify/device', { headers: as(host.token), body: { deviceId: 5 } })).status).toBe(400)
  })

  it('connects the server’s Spotify account before any room exists; Spotify rooms can then be created', async () => {
    const spotify = createFakeEnabledSpotifyGate()
    const s = await start({ providers: createFakeProviders({ spotify }) })
    const status = async () => (await api<{ connected: boolean; device: unknown }>(s.url, '/api/spotify/status')).body

    expect(await status()).toMatchObject({ connected: false })
    // Spotify rooms need the account first.
    const early = await api<{ error: ApiError }>(s.url, '/api/rooms', {
      body: { profile: { name: 'Host', avatar: avatar() }, settings: { playbackMode: 'spotify', djMode: 'auto' } },
    })
    expect(early.body.error.code).toBe('PROVIDER_UNAVAILABLE')

    // Create screen: a link without any session.
    const link = await api<{ url: string; code: string }>(s.url, '/api/spotify/link', { method: 'POST' })
    expect(link.status).toBe(200)
    const opened = await api(s.url, new URL(link.body.url).pathname)
    expect(opened.status).toBe(302)
    const cookie = (opened.headers.get('set-cookie') ?? '').split(';')[0]!
    const state = new URL(opened.headers.get('location')!).searchParams.get('state')!
    const done = await api(s.url, `/api/spotify/callback?code=abc&state=${state}`, { headers: { cookie } })
    expect(done.headers.get('location')).toMatch(/\/spotify\/connected$/)
    expect(spotify.connected.has('account')).toBe(true)
    // On the server computer (tests run on 127.0.0.1) the device is shown even without a room.
    expect(await status()).toMatchObject({ connected: true, device: { status: 'ok' } })

    const created = await api<SessionResponse>(s.url, '/api/rooms', {
      body: { profile: { name: 'Host', avatar: avatar() }, settings: { playbackMode: 'spotify', djMode: 'auto' } },
    })
    expect(created.status).toBe(201)
    // A second room uses the same account: nothing to reconnect.
    const second = await createRoom(s.url)
    const roomStatus = await api<{ connected: boolean }>(s.url, '/api/spotify/status', {
      headers: { authorization: `Bearer ${second.token}` },
    })
    expect(roomStatus.body.connected).toBe(true)
  })

  it('replaces older links of the same room and refuses everything while Spotify is disabled', async () => {
    const spotify = createFakeEnabledSpotifyGate()
    const s = await start({ providers: createFakeProviders({ spotify }) })
    const host = await createRoom(s.url)
    const issue = () =>
      api<{ code: string }>(s.url, '/api/spotify/link', { method: 'POST', headers: { authorization: `Bearer ${host.token}` } })
    const first = await issue()
    const second = await issue()
    expect((await api(s.url, `/api/spotify/start/${first.body.code}`)).headers.get('location')).toMatch(/\/spotify\/expired$/)
    expect((await api(s.url, `/api/spotify/start/${second.body.code}`)).status).toBe(302)

    const off = await start()
    const offHost = await createRoom(off.url)
    const refused = await api<{ error: ApiError }>(off.url, '/api/spotify/link', {
      method: 'POST',
      headers: { authorization: `Bearer ${offHost.token}` },
    })
    expect(refused.body.error.code).toBe('PROVIDER_UNAVAILABLE')
    expect((await api<{ error: ApiError }>(off.url, '/api/spotify/start/AAAAAAAA')).body.error.code).toBe('PROVIDER_UNAVAILABLE')
  })
})

describe('Spectator sessions (S7)', () => {
  it('counts only connected or recently issued spectator sessions against the limit', async () => {
    const clock = new ManualClock()
    const s = await start({ clock })
    const host = await createRoom(s.url)
    const issued: SessionResponse[] = []
    for (let i = 0; i < MAX_SPECTATORS_PER_ROOM; i++) issued.push(await spectate(s.url, host.code))
    const full = await api<{ error: ApiError }>(s.url, `/api/rooms/${host.code}/spectate`, { body: {} })
    expect(full.status).toBe(409)
    expect(full.body.error.code).toBe('ROOM_FULL')
    // One of them actually connects; the others never do.
    const tv = await connect(s.url, issued[0]!)
    clock.advance(2 * 60_000)
    const again = await spectate(s.url, host.code)
    expect(again.role).toBe('spectator')
    // Never-connected sessions expire on the next sweep; the connected TV keeps its session.
    s.server.registry.sweep(clock.now())
    expect(await connectError(s.url, { token: issued[1]!.token })).toBe('UNAUTHORIZED')
    expect(tv.disconnected).toBe(false)
    expect((await tv.request('clock:ping', { clientSentAt: 1 })).ok).toBe(true)
  })

  it('expires idle spectator sessions and removes them from the engine', async () => {
    const clock = new ManualClock()
    const s = await start({ clock })
    const host = await createRoom(s.url)
    const tvSession = await spectate(s.url, host.code)
    const tv = await connect(s.url, tvSession)
    const engine = engineOf(s, host.code)
    tv.close()
    const room = s.server.registry.getByCode(host.code)!
    await until(() => room.connectionCount === 0, 2_000, 'tv detached')
    clock.advance(9 * 60_000)
    s.server.registry.sweep(clock.now())
    expect(commandsOf(engine, 'SPECTATOR_LEAVE')).toHaveLength(0)
    clock.advance(60_000)
    s.server.registry.sweep(clock.now())
    expect(commandsOf(engine, 'SPECTATOR_LEAVE')).toEqual([{ type: 'SPECTATOR_LEAVE', spectatorId: tvSession.participantId }])
    expect(await connectError(s.url, { token: tvSession.token })).toBe('UNAUTHORIZED')
  })

  it('removes a spectator that leaves from the engine', async () => {
    const s = await start()
    const host = await createRoom(s.url)
    const tvSession = await spectate(s.url, host.code)
    const tv = await connect(s.url, tvSession)
    const engine = engineOf(s, host.code)
    expect((await tv.request('room:leave')).ok).toBe(true)
    await until(() => tv.ended?.reason === 'left' && tv.disconnected, 2_000, 'tv left')
    expect(commandsOf(engine, 'SPECTATOR_LEAVE')).toEqual([{ type: 'SPECTATOR_LEAVE', spectatorId: tvSession.participantId }])
    expect(s.server.registry.getByCode(host.code)!.publicState().spectators).toEqual([])
  })

  it('lets the host kick a spectator, which ends and bans that session', async () => {
    const s = await start()
    const host = await createRoom(s.url)
    const p2 = await joinRoom(s.url, host.code, 'Bob')
    const h = await connect(s.url, host)
    const bob = await connect(s.url, p2)
    const tvSession = await spectate(s.url, host.code)
    const tv = await connect(s.url, tvSession)
    const engine = engineOf(s, host.code)

    expect(await bob.request('room:kick', { playerId: tvSession.participantId })).toEqual({ ok: false, error: { code: 'NOT_HOST' } })
    expect(await h.request('room:kick', { playerId: tvSession.participantId })).toEqual({ ok: true, data: undefined })
    expect(commandsOf(engine, 'KICK_SPECTATOR')).toEqual([
      { type: 'KICK_SPECTATOR', by: p2.participantId, spectatorId: tvSession.participantId },
      { type: 'KICK_SPECTATOR', by: host.participantId, spectatorId: tvSession.participantId },
    ])
    expect(commandsOf(engine, 'KICK')).toEqual([])
    await until(() => tv.ended?.reason === 'kicked' && tv.disconnected, 2_000, 'tv kicked')
    expect(await connectError(s.url, { token: tvSession.token })).toBe('UNAUTHORIZED')
    // The kicked device cannot come straight back with its old session…
    const banned = await api<{ error: ApiError }>(s.url, `/api/rooms/${host.code}/spectate`, {
      body: { resumeToken: tvSession.token },
    })
    expect(banned.status).toBe(401)
    expect(banned.body.error.code).toBe('UNAUTHORIZED')
    // …but a fresh spectator session is possible (party game: documented choice).
    const fresh = await spectate(s.url, host.code)
    expect(fresh.participantId).not.toBe(tvSession.participantId)
  })

  it('bans a kicked player’s resume token from rejoining', async () => {
    const s = await start()
    const host = await createRoom(s.url)
    const p2 = await joinRoom(s.url, host.code, 'Bob')
    const h = await connect(s.url, host)
    const bob = await connect(s.url, p2)
    expect((await h.request('room:kick', { playerId: p2.participantId })).ok).toBe(true)
    await until(() => bob.ended?.reason === 'kicked', 2_000, 'bob kicked')
    const banned = await api<{ error: ApiError }>(s.url, `/api/rooms/${host.code}/join`, {
      body: { profile: { name: 'Bob', avatar: avatar() }, resumeToken: p2.token },
    })
    expect(banned.status).toBe(401)
    expect(banned.body.error.code).toBe('UNAUTHORIZED')
    const fresh = await joinRoom(s.url, host.code, 'Bob')
    expect(fresh.participantId).not.toBe(p2.participantId)
  })
})

describe('Security headers (S10)', () => {
  it('restricts connect-src to the app itself and the configured origins', async () => {
    const s = await start({}, testConfig({ webOrigins: ['https://play.example', 'http://localhost:5173'] }))
    const res = await api(s.url, '/api/health')
    const csp = res.headers.get('content-security-policy') ?? ''
    const connectSrc = csp.split(';').find((d) => d.trim().startsWith('connect-src'))!.trim().split(/\s+/).slice(1)
    expect(connectSrc).toContain("'self'")
    expect(connectSrc).not.toContain('ws:')
    expect(connectSrc).not.toContain('wss:')
    expect(connectSrc).toContain('wss://play.example')
    expect(connectSrc).toContain('ws://localhost:5173')
    // Same host as the page (older WebKit does not match ws: with 'self').
    const host = new URL(s.url).host
    expect(connectSrc).toContain(`ws://${host}`)
    for (const entry of connectSrc) expect(entry).toMatch(/^('self'|wss?:\/\/[A-Za-z0-9.:[\]-]+)$/)
  })

  it('does not reflect a malformed Host header into the CSP', async () => {
    const s = await start()
    const port = new URL(s.url).port
    const raw = await new Promise<string>((resolve, reject) => {
      // fetch() cannot send a custom Host header; use a raw socket.
      void import('node:net').then(({ connect: tcp }) => {
        const socket = tcp(Number(port), '127.0.0.1', () => {
          socket.write('GET /api/health HTTP/1.1\r\nHost: evil.example;script-src *\r\nConnection: close\r\n\r\n')
        })
        let data = ''
        socket.on('data', (chunk) => (data += chunk.toString()))
        socket.on('end', () => resolve(data))
        socket.on('error', reject)
      })
    })
    const csp = /content-security-policy: (.*)\r\n/i.exec(raw)?.[1] ?? ''
    expect(csp).not.toContain('evil.example')
    expect(csp).not.toMatch(/script-src \*/)
  })

  it('sends Cross-Origin-Opener-Policy and Origin-Agent-Cluster only over HTTPS', async () => {
    const s = await start({}, testConfig({ trustProxy: 1 }))
    const plain = await api(s.url, '/api/health')
    expect(plain.headers.get('cross-origin-opener-policy')).toBeNull()
    expect(plain.headers.get('origin-agent-cluster')).toBeNull()
    const secure = await api(s.url, '/api/health', { headers: { 'x-forwarded-proto': 'https' } })
    expect(secure.headers.get('cross-origin-opener-policy')).toBe('same-origin')
    expect(secure.headers.get('origin-agent-cluster')).toBe('?1')
  })
})

// Keep `sleep` referenced for debugging helpers.
void sleep
