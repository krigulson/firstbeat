/**
 * Transport, session and runtime tests against a real server (Fastify + Socket.IO on an
 * ephemeral port) using a minimal fake RoomEngine, so they run independently of the real
 * game engine. Real-engine gameplay is covered in game-flow.test.ts.
 */
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { pino } from 'pino'
import { afterEach, describe, expect, it } from 'vitest'
import { io as ioClient } from 'socket.io-client'
import type { ApiError, ProviderInfo, SessionResponse } from '@firstbeat/shared'
import { MAX_PLAYERS_PER_ROOM, RATE_LIMITS } from '@firstbeat/shared'
import { InMemoryRoomRepository } from '../src/persistence/in-memory-repository'
import { REDACT_PATHS } from '../src/logger'
import { createFakeEngineFactory } from './helpers/fake-engine'
import { createFakeEnabledSpotifyGate, createFakeProviders } from './helpers/fake-providers'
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

function connectError(url: string, auth: Record<string, unknown> | undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, { ...(auth ? { auth } : {}), transports: ['websocket'], forceNew: true, reconnection: false })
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

describe('REST API', () => {
  it('serves health and provider info', async () => {
    const { url } = await start()
    const health = await api<{ status: string }>(url, '/api/health')
    expect(health.status).toBe(200)
    expect(health.body.status).toBe('ok')

    const providers = await api<ProviderInfo>(url, '/api/providers')
    expect(providers.status).toBe(200)
    const spotifyMode = providers.body.playbackModes.find((m) => m.mode === 'spotify')
    expect(spotifyMode?.available).toBe(false)
    expect(providers.body.playbackModes.find((m) => m.mode === 'demo')).toMatchObject({ available: true, isRealAudio: false })
    expect(providers.body.spotify.gameplayEnabled).toBe(false)
    expect(providers.body.spotify.policyNote.length).toBeGreaterThan(0)
  })

  it('creates a room with a host session', async () => {
    const { url, server } = await start()
    const session = await createRoom(url, 'Mari')
    expect(session.role).toBe('player')
    expect(session.code).toMatch(/^[A-HJKMNP-Z2-9]{5}$/)
    expect(session.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(session.roomId).toMatch(/^[0-9a-f-]{36}$/)
    const room = server.registry.getByCode(session.code)
    expect(room?.publicState().hostId).toBe(session.participantId)
  })

  it('rejects invalid payloads, malformed JSON and spotify settings with stable error codes', async () => {
    const { url } = await start()
    const bad = await api<{ error: ApiError }>(url, '/api/rooms', { body: { profile: { name: '', avatar: avatar() } } })
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('INVALID_PAYLOAD')

    const malformed = await api<{ error: ApiError }>(url, '/api/rooms', {
      body: '{"profile":',
      headers: { 'content-type': 'application/json' },
    })
    expect(malformed.status).toBe(400)
    expect(malformed.body.error).toEqual({ code: 'INVALID_PAYLOAD' })
    expect(JSON.stringify(malformed.body)).not.toMatch(/at .*\.(ts|js)/)

    const spotify = await api<{ error: ApiError }>(url, '/api/rooms', {
      body: { profile: { name: 'A', avatar: avatar() }, settings: { playbackMode: 'spotify' } },
    })
    expect(spotify.status).toBe(403)
    expect(spotify.body.error.code).toBe('PROVIDER_UNAVAILABLE')

    const invalidSettings = await api<{ error: ApiError }>(url, '/api/rooms', {
      body: { profile: { name: 'A', avatar: avatar() }, settings: { categoryIds: ['free', '1990s'] } },
    })
    expect(invalidSettings.status).toBe(400)
    expect(invalidSettings.body.error.code).toBe('INVALID_SETTINGS')
  })

  it('joins with name collision handling and resumes with a resume token', async () => {
    const { url, server } = await start()
    const host = await createRoom(url, 'Alice')
    const p2 = await joinRoom(url, host.code, 'alice')
    const p3 = await joinRoom(url, host.code.toLowerCase(), 'Alice')
    const names = server.registry.getByCode(host.code)!.publicState().players.map((p) => p.name)
    expect(names).toEqual(['Alice', 'alice 2', 'Alice 3'])
    expect(new Set([host.participantId, p2.participantId, p3.participantId]).size).toBe(3)

    const resumed = await joinRoom(url, host.code, 'Someone else', p2.token)
    expect(resumed.participantId).toBe(p2.participantId)
    expect(resumed.token).toBe(p2.token)
    expect(server.registry.getByCode(host.code)!.publicState().players).toHaveLength(3)

    // A token for another room is ignored (fresh join instead).
    const other = await createRoom(url, 'Other')
    const fresh = await joinRoom(url, host.code, 'Bob', other.token)
    expect(fresh.participantId).not.toBe(other.participantId)
  })

  it('truncates deduplicated names to the maximum length', async () => {
    const { url, server } = await start()
    const host = await createRoom(url, 'ABCDEFGHIJKLMNOPQRST')
    await joinRoom(url, host.code, 'ABCDEFGHIJKLMNOPQRST')
    const names = server.registry.getByCode(host.code)!.publicState().players.map((p) => p.name)
    expect(names[1]).toBe('ABCDEFGHIJKLMNOPQR 2')
  })

  it('answers unknown, malformed and closed room codes uniformly', async () => {
    const { url, server } = await start()
    const host = await createRoom(url)
    server.registry.getByCode(host.code)!.close()
    const bodies = await Promise.all(
      ['ZZZZZ', 'not-a-code!!', host.code].map((code) =>
        api<{ error: ApiError }>(url, `/api/rooms/${encodeURIComponent(code)}/join`, {
          body: { profile: { name: 'X', avatar: avatar() } },
        }),
      ),
    )
    for (const res of bodies) {
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ error: { code: 'ROOM_NOT_FOUND' } })
    }
    const spectateRes = await api<{ error: ApiError }>(url, '/api/rooms/ZZZZZ/spectate', { body: {} })
    expect(spectateRes.status).toBe(404)
    expect(spectateRes.body.error.code).toBe('ROOM_NOT_FOUND')
  })

  it('rejects joins beyond the room capacity with ROOM_FULL', async () => {
    const { url } = await start()
    const host = await createRoom(url, 'P0')
    for (let i = 1; i < MAX_PLAYERS_PER_ROOM; i++) await joinRoom(url, host.code, `P${i}`)
    const res = await api<{ error: ApiError }>(url, `/api/rooms/${host.code}/join`, {
      body: { profile: { name: 'Late', avatar: avatar() } },
    })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('ROOM_FULL')
  })

  it('creates spectator sessions and resumes them', async () => {
    const { url } = await start()
    const host = await createRoom(url)
    const tv = await spectate(url, host.code)
    expect(tv.role).toBe('spectator')
    const again = await api<SessionResponse>(url, `/api/rooms/${host.code}/spectate`, { body: { resumeToken: tv.token } })
    expect(again.body.participantId).toBe(tv.participantId)
    const empty = await api<SessionResponse>(url, `/api/rooms/${host.code}/spectate`, { method: 'POST' })
    expect(empty.status).toBe(200)
  })

  it('rate-limits room entry per IP with RATE_LIMITED', async () => {
    const { url } = await start({ roomEntryPerMinute: 3 })
    const host = await createRoom(url)
    await joinRoom(url, host.code, 'B')
    await joinRoom(url, host.code, 'C')
    const res = await api<{ error: ApiError }>(url, `/api/rooms/${host.code}/join`, {
      body: { profile: { name: 'D', avatar: avatar() } },
    })
    expect(res.status).toBe(429)
    expect(res.body.error.code).toBe('RATE_LIMITED')
  })

  it('enforces the global room cap', async () => {
    const { url } = await start({}, testConfig({ maxRooms: 2 }))
    await createRoom(url)
    await createRoom(url)
    const res = await api<{ error: ApiError }>(url, '/api/rooms', { body: { profile: { name: 'A', avatar: avatar() } } })
    expect(res.status).toBe(429)
    expect(res.body.error.code).toBe('RATE_LIMITED')
  })

  it('sends security headers and JSON 404s for unknown API routes', async () => {
    const { url } = await start()
    const res = await api<{ error: ApiError }>(url, '/api/nope')
    expect(res.status).toBe(404)
    expect(res.body.error.code).toBe('INVALID_PAYLOAD')
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain('connect-src')
    expect(csp).toContain('img-src')
    expect(csp).toContain('data:')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('serves the SPA with history fallback when a dist directory exists', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'firstbeat-web-'))
    try {
      writeFileSync(join(dir, 'index.html'), '<!doctype html><title>FIRSTBEAT</title>')
      mkdirSync(join(dir, 'assets'))
      writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)')
      const { url } = await start({}, testConfig({ webDistDir: dir }))
      const root = await api<string>(url, '/')
      expect(root.status).toBe(200)
      expect(root.body).toContain('FIRSTBEAT')
      const deep = await api<string>(url, '/room/ABCDE')
      expect(deep.status).toBe(200)
      expect(deep.body).toContain('FIRSTBEAT')
      expect(deep.headers.get('cache-control')).toBe('no-cache')
      const asset = await api<string>(url, '/assets/app-abc123.js')
      expect(asset.status).toBe(200)
      expect(asset.headers.get('cache-control')).toContain('immutable')
      const missingAsset = await api(url, '/assets/missing.js')
      expect(missingAsset.status).toBe(404)
      const apiMiss = await api<{ error: ApiError }>(url, '/api/unknown')
      expect(apiMiss.status).toBe(404)
      expect(apiMiss.body.error.code).toBe('INVALID_PAYLOAD')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Socket gateway', () => {
  it('rejects connections without or with an invalid token', async () => {
    const { url } = await start()
    await createRoom(url)
    expect(await connectError(url, undefined)).toBe('UNAUTHORIZED')
    expect(await connectError(url, { token: 'x'.repeat(43) })).toBe('UNAUTHORIZED')
    expect(await connectError(url, { token: 12345 })).toBe('UNAUTHORIZED')
  })

  it('sends snapshots on connect and marks the player connected', async () => {
    const { url } = await start()
    const host = await createRoom(url, 'Host')
    const c = await connect(url, host)
    expect(c.state.code).toBe(host.code)
    await c.waitForState((s) => s.players[0]?.connected === true, 'host connected')
    expect(c.priv.playerId).toBe(host.participantId)

    const sync = await c.request('room:sync')
    expect(sync.ok).toBe(true)
    if (sync.ok) {
      expect(sync.data.private?.playerId).toBe(host.participantId)
      expect(sync.data.spectator).toBeNull()
    }

    const ping = await c.request('clock:ping', { clientSentAt: 123 })
    expect(ping).toMatchObject({ ok: true, data: { clientSentAt: 123 } })
  })

  it('replaces a previous connection of the same participant', async () => {
    const { url, server } = await start()
    const host = await createRoom(url)
    const first = await connect(url, host)
    const second = await connect(url, host)
    await until(() => first.replaced && first.disconnected, 2_000, 'first replaced')
    expect(second.disconnected).toBe(false)
    await sleep(50)
    // The replaced socket's disconnect must not mark the player offline.
    expect(server.registry.getByCode(host.code)!.publicState().players[0]!.connected).toBe(true)
    const res = await second.request('clock:ping', { clientSentAt: 1 })
    expect(res.ok).toBe(true)
  })

  it('marks players offline on disconnect', async () => {
    const { url, server } = await start()
    const host = await createRoom(url)
    const p2 = await joinRoom(url, host.code, 'Bob')
    await connect(url, host)
    const bob = await connect(url, p2)
    bob.close()
    const room = server.registry.getByCode(host.code)!
    await until(() => room.publicState().players.find((p) => p.id === p2.participantId)?.connected === false, 2_000, 'bob offline')
  })

  it('validates payloads and enforces roles', async () => {
    const { url } = await start()
    const host = await createRoom(url)
    const c = await connect(url, host)
    const bad = await c.request('buzz', { windowId: '', buzzId: 'x' } as never)
    expect(bad).toEqual({ ok: false, error: { code: 'INVALID_PAYLOAD' } })
    const extra = await c.request('dj:selectTrack', { candidateId: 'a', custom: { title: 'x', artist: 'y', year: null } } as never)
    expect(extra.ok).toBe(false)
    if (!extra.ok) expect(extra.error.code).toBe('INVALID_PAYLOAD')

    const tvSession = await spectate(url, host.code)
    const tv = await connect(url, tvSession)
    expect(tv.spectatorStates.at(-1)?.spectatorId).toBe(tvSession.participantId)
    const tvBuzz = await tv.request('buzz', { windowId: 'w', buzzId: 'b' })
    expect(tvBuzz).toEqual({ ok: false, error: { code: 'UNAUTHORIZED' } })
    const tvStart = await tv.request('game:start')
    expect(tvStart).toEqual({ ok: false, error: { code: 'UNAUTHORIZED' } })
    await c.waitForState((s) => s.spectatorCount === 1, 'spectator counted')
  })

  it('maps engine rejections to error acks', async () => {
    const { url } = await start()
    const host = await createRoom(url)
    const p2 = await joinRoom(url, host.code, 'Bob')
    const bob = await connect(url, p2)
    const res = await bob.request('game:start')
    expect(res).toEqual({ ok: false, error: { code: 'NOT_HOST' } })
    const settings = await bob.request('room:updateSettings', { rounds: 5 })
    expect(settings).toEqual({ ok: false, error: { code: 'NOT_HOST' } })
  })

  it('arbitrates simultaneous buzzes: exactly one winner, everyone learns the winner', async () => {
    const { url, server, engineFactory } = await start()
    const host = await createRoom(url, 'P0')
    const sessions = [host]
    for (let i = 1; i < 6; i++) sessions.push(await joinRoom(url, host.code, `P${i}`))
    const players = await Promise.all(sessions.map((s) => connect(url, s)))
    const room = server.registry.getByCode(host.code)!
    const engine = engineFactory.engines.get(room.roomId)!
    engine.openBuzzWindow('w1')
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' }) // trigger a broadcast
    const acks = await Promise.all(players.map((p, i) => p.request('buzz', { windowId: 'w1', buzzId: `b${i}` })))
    const datas = acks.map((a) => {
      expect(a.ok).toBe(true)
      return a.ok ? a.data : null
    })
    const winners = datas.filter((d) => d?.accepted)
    expect(winners).toHaveLength(1)
    const winnerId = datas.find((d) => d?.accepted)!.winnerId
    expect(winnerId).toBeTruthy()
    for (const d of datas) expect(d?.winnerId).toBe(winnerId)
  })

  it('rate-limits socket event floods', async () => {
    const { url } = await start()
    const host = await createRoom(url)
    const c = await connect(url, host)
    const acks = await Promise.all(
      Array.from({ length: RATE_LIMITS.socketEventsPerSecond + 10 }, (_, i) => c.request('clock:ping', { clientSentAt: i })),
    )
    const limited = acks.filter((a) => !a.ok && a.error.code === 'RATE_LIMITED')
    expect(limited.length).toBeGreaterThanOrEqual(10)
  })

  it('limits buzz spam per socket', async () => {
    const { url, server, engineFactory } = await start()
    const host = await createRoom(url)
    const c = await connect(url, host)
    const room = server.registry.getByCode(host.code)!
    engineFactory.engines.get(room.roomId)!.openBuzzWindow('w1')
    const acks = await Promise.all(
      Array.from({ length: RATE_LIMITS.buzzPerSecond + 3 }, (_, i) => c.request('buzz', { windowId: 'w1', buzzId: `b${i}` })),
    )
    expect(acks.filter((a) => !a.ok && a.error.code === 'RATE_LIMITED')).toHaveLength(3)
  })

  it('ends and revokes the session of a kicked player', async () => {
    const { url } = await start()
    const host = await createRoom(url)
    const p2 = await joinRoom(url, host.code, 'Bob')
    const h = await connect(url, host)
    const bob = await connect(url, p2)
    const res = await h.request('room:kick', { playerId: p2.participantId })
    expect(res.ok).toBe(true)
    await until(() => bob.ended?.reason === 'kicked' && bob.disconnected, 2_000, 'bob kicked')
    expect(await connectError(url, { token: p2.token })).toBe('UNAUTHORIZED')
    // The kicked token can no longer be used to resume, nor to rejoin (per-room ban list)…
    const banned = await api<{ error: ApiError }>(url, `/api/rooms/${host.code}/join`, {
      body: { profile: { name: 'Bob', avatar: avatar() }, resumeToken: p2.token },
    })
    expect(banned.status).toBe(401)
    // …while a fresh join (new profile, no old session) is allowed.
    const rejoin = await joinRoom(url, host.code, 'Bob')
    expect(rejoin.participantId).not.toBe(p2.participantId)
  })

  it('closes the room when the last player leaves', async () => {
    const { url, server } = await start()
    const host = await createRoom(url)
    const tvSession = await spectate(url, host.code)
    const h = await connect(url, host)
    const tv = await connect(url, tvSession)
    const res = await h.request('room:leave')
    expect(res.ok).toBe(true)
    await until(() => h.ended?.reason === 'left', 2_000, 'host left')
    await until(() => tv.ended?.reason === 'room_closed', 2_000, 'tv notified')
    expect(server.registry.getByCode(host.code)).toBeNull()
  })

  it('lets spectators leave', async () => {
    const { url } = await start()
    const host = await createRoom(url)
    const tvSession = await spectate(url, host.code)
    const tv = await connect(url, tvSession)
    const res = await tv.request('room:leave')
    expect(res.ok).toBe(true)
    await until(() => tv.ended?.reason === 'left' && tv.disconnected, 2_000, 'tv left')
    expect(await connectError(url, { token: tvSession.token })).toBe('UNAUTHORIZED')
  })

  it('measures latency from heartbeats and reports it to the engine', async () => {
    const { url, server } = await start({ pingIntervalMs: 50, pingTimeoutMs: 1_000 })
    const host = await createRoom(url)
    await connect(url, host)
    const room = server.registry.getByCode(host.code)!
    await until(() => room.publicState().players[0]!.latencyMs !== null, 3_000, 'latency sample')
  })
})

describe('Room runtime', () => {
  it('fires the engine deadline through the injected clock and broadcasts the change', async () => {
    const clock = new ManualClock()
    const { url, server, engineFactory } = await start({ clock })
    const host = await createRoom(url)
    const c = await connect(url, host)
    const room = server.registry.getByCode(host.code)!
    const engine = engineFactory.engines.get(room.roomId)!
    engine.setDeadline(clock.now() + 5_000)
    room.dispatch({ type: 'PROVIDER_STATUS', status: 'ready' }) // re-arm timer
    clock.advance(4_999)
    await sleep(30)
    expect(c.state.phase).toBe('LOBBY')
    clock.advance(1)
    await c.waitForPhase('TRACK_REVEAL')
    expect(c.events.some((e) => e.type === 'round_revealed')).toBe(true)
  })

  it('closes rooms that stay empty past the TTL', async () => {
    const clock = new ManualClock()
    const { url, server } = await start({ clock }, testConfig({ emptyRoomTtlMs: 60_000 }))
    const host = await createRoom(url)
    const busy = await createRoom(url)
    await connect(url, busy)
    clock.advance(60_000)
    expect(server.registry.sweep(clock.now())).toBe(1)
    expect(server.registry.getByCode(host.code)).toBeNull()
    expect(server.registry.getByCode(busy.code)).not.toBeNull()
  })

  it('restores rooms and sessions after a restart', async () => {
    const repository = new InMemoryRoomRepository()
    const engineFactory = createFakeEngineFactory()
    const first = await start({ repository, engineFactory })
    const host = await createRoom(first.url, 'Host')
    const p2 = await joinRoom(first.url, host.code, 'Bob')
    await sleep(10)
    await first.close()
    servers.splice(servers.indexOf(first), 1)

    const second = await start({ repository, engineFactory })
    const room = second.server.registry.getByCode(host.code)
    expect(room).not.toBeNull()
    expect(room!.publicState().players.map((p) => p.name)).toEqual(['Host', 'Bob'])
    const engine = engineFactory.engines.get(room!.roomId)!
    expect(engine.commands.some((c) => c.type === 'RECOVER_AFTER_RESTART')).toBe(true)
    const bob = await connect(second.url, p2)
    expect(bob.priv.playerId).toBe(p2.participantId)
  })
})

describe('Spotify gate', () => {
  it('answers 403 PROVIDER_UNAVAILABLE with the policy note while disabled', async () => {
    const { url } = await start()
    const host = await createRoom(url)
    const auth = { authorization: `Bearer ${host.token}` }
    for (const [method, path] of [
      ['POST', '/api/spotify/authorize'],
      ['GET', '/api/spotify/callback?code=a&state=b'],
      ['GET', '/api/spotify/status'],
      ['POST', '/api/spotify/disconnect'],
    ] as const) {
      const res = await api<{ error: ApiError }>(url, path, { method, headers: auth })
      expect(res.status).toBe(403)
      expect(res.body.error.code).toBe('PROVIDER_UNAVAILABLE')
      expect(res.body.error.message).toBeTruthy()
    }
    const c = await connect(url, host)
    const res = await c.request('room:updateSettings', { playbackMode: 'spotify' })
    expect(res).toEqual({ ok: false, error: { code: 'PROVIDER_UNAVAILABLE' } })
    const catalog = await c.request('room:updateSettings', { catalogSource: 'spotify' })
    expect(catalog).toEqual({ ok: false, error: { code: 'PROVIDER_UNAVAILABLE' } })
  })

  it('runs the OAuth flow for the host when enabled and only then allows spotify mode', async () => {
    const spotify = createFakeEnabledSpotifyGate()
    const { url } = await start({ providers: createFakeProviders({ spotify }) })
    const host = await createRoom(url)
    const p2 = await joinRoom(url, host.code, 'Bob')
    const c = await connect(url, host)

    expect((await c.request('room:updateSettings', { playbackMode: 'spotify' })).ok).toBe(false)

    const unauth = await api<{ error: ApiError }>(url, '/api/spotify/authorize', { method: 'POST' })
    expect(unauth.status).toBe(401)
    const notHost = await api<{ error: ApiError }>(url, '/api/spotify/authorize', {
      method: 'POST',
      headers: { authorization: `Bearer ${p2.token}` },
    })
    expect(notHost.status).toBe(403)
    expect(notHost.body.error.code).toBe('NOT_HOST')

    const start1 = await api<{ authorizeUrl: string }>(url, '/api/spotify/authorize', {
      method: 'POST',
      headers: { authorization: `Bearer ${host.token}` },
    })
    expect(start1.status).toBe(200)
    const state = new URL(start1.body.authorizeUrl).searchParams.get('state')!
    // The callback must come from the browser that started the flow (state cookie).
    const cookie = (start1.headers.get('set-cookie') ?? '').split(';')[0]!
    const cb = await api(url, `/api/spotify/callback?code=abc&state=${state}`, { headers: { cookie } })
    expect(cb.status).toBe(302)
    expect(cb.headers.get('location')).toContain(`/spotify/connected?room=${host.code}`)

    const status = await api<{ connected: boolean }>(url, '/api/spotify/status', {
      headers: { authorization: `Bearer ${p2.token}` },
    })
    expect(status.body.connected).toBe(true)
    expect((await c.request('room:updateSettings', { playbackMode: 'spotify' })).ok).toBe(true)

    const disc = await api(url, '/api/spotify/disconnect', { method: 'POST', headers: { authorization: `Bearer ${host.token}` } })
    expect(disc.status).toBe(200)
    const bad = await api(url, '/api/spotify/callback?error=access_denied')
    expect(bad.status).toBe(302)
    expect(bad.headers.get('location')).toContain('/spotify/error')
  })
})

describe('Logging', () => {
  it('never writes session tokens to the logs', async () => {
    const lines: string[] = []
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(chunk.toString())
        cb()
      },
    })
    const logger = pino({ level: 'trace', redact: { paths: REDACT_PATHS, censor: '[redacted]' } }, sink)
    const { url } = await start({ logger }, testConfig({ nodeEnv: 'development' }))
    const host = await createRoom(url)
    const p2 = await joinRoom(url, host.code, 'Bob', 'y'.repeat(43))
    const c = await connect(url, p2)
    await c.request('buzz', { windowId: 'nope', buzzId: 'x' })
    await api(url, '/api/spotify/status', { headers: { authorization: `Bearer ${host.token}` } })
    await sleep(50)
    const all = lines.join('\n')
    expect(all.length).toBeGreaterThan(0)
    expect(all).not.toContain(host.token)
    expect(all).not.toContain(p2.token)
  })
})
