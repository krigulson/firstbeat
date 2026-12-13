import type { PlaybackObservation } from '@firstbeat/music-provider'
import type { ClipWindow, Track } from '@firstbeat/shared'
import { describe, expect, it, vi } from 'vitest'
import { createSpotifyPlaybackProvider, parseSpotifyTrack } from '../src'
import type { SpotifyAccessTokenSource } from '../src'
import {
  FakeFetch,
  ManualClock,
  enabledConfig,
  json,
  noContent,
  spotifyTrackJson,
  staticTokens,
} from './helpers'

const API = 'https://api.spotify.com/v1'
const TRACK = parseSpotifyTrack(spotifyTrackJson())!
const URI = `spotify:track:${TRACK.providerTrackId}`
const CLIP: ClipWindow = { startMs: 60_000, durationMs: 10_000, strategy: 'random_window' }

const devices = (...list: Array<Record<string, unknown>>) => json(200, { devices: list })
const speaker = {
  id: 'dev-speaker',
  name: 'Living Room',
  is_active: false,
  is_restricted: false,
  type: 'Speaker',
}
const phone = {
  id: 'dev-phone',
  name: 'Phone',
  is_active: true,
  is_restricted: false,
  type: 'Smartphone',
}
const player = (isPlaying: boolean, progressMs: number, uri = URI) =>
  json(200, {
    is_playing: isPlaying,
    progress_ms: progressMs,
    item: { uri },
    device: { id: 'dev-phone' },
  })

function setup(
  options: { tokens?: SpotifyAccessTokenSource | null; preferredDeviceName?: string } = {},
) {
  const fake = new FakeFetch()
  const clock = new ManualClock()
  const reports: PlaybackObservation[] = []
  const provider = createSpotifyPlaybackProvider({
    config: enabledConfig(),
    tokensForRoom: () => (options.tokens === undefined ? staticTokens('token-1') : options.tokens),
    fetch: fake.fetch,
    now: clock.now,
    sleep: clock.sleep,
    preferredDeviceName: options.preferredDeviceName,
    confirmTimeoutMs: 2_000,
    pollIntervalMs: 500,
  })
  const session = provider.createSession({ roomId: 'room-1', report: (o) => reports.push(o) })
  return { fake, clock, reports, provider, session }
}

async function prepared(ctx: ReturnType<typeof setup>) {
  ctx.fake.on('GET', `${API}/me/player/devices`, () => devices(speaker, phone))
  await ctx.session.prepare('c1', 1, TRACK, CLIP)
}

describe('createSpotifyPlaybackProvider', () => {
  it('declares server-driven real audio that needs auth and Premium', async () => {
    const { provider } = setup()
    expect(provider.mode).toBe('spotify')
    expect(provider.capabilities).toMatchObject({
      mode: 'spotify',
      execution: 'server_api',
      isRealAudio: true,
      requiresUserAuth: true,
      requiresPremium: true,
    })
    expect(await provider.availability()).toEqual({ available: true })
  })

  it('reports session availability from the account and its devices', async () => {
    expect(await setup({ tokens: null }).session.availability()).toEqual({
      available: false,
      reason: 'not_authorized',
    })
    const none = setup()
    none.fake.on('GET', `${API}/me/player/devices`, () =>
      devices({ ...speaker, is_restricted: true }),
    )
    expect(await none.session.availability()).toEqual({ available: false, reason: 'no_device' })
    const ok = setup()
    ok.fake.on('GET', `${API}/me/player/devices`, () => devices(phone))
    expect(await ok.session.availability()).toEqual({ available: true })
  })
})

describe('Spotify playback session', () => {
  it('prepare picks a device and reports ready without starting playback', async () => {
    const ctx = setup({ preferredDeviceName: 'living room' })
    await prepared(ctx)
    expect(ctx.reports).toEqual([{ commandId: 'c1', roundNumber: 1, status: 'ready' }])
    expect(ctx.fake.calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /v1/me/player/devices',
    ])
  })

  it('prepare rejects non-Spotify tracks and reports missing devices', async () => {
    const ctx = setup()
    const builtin: Track = { ...TRACK, id: 'builtin:x', provider: 'builtin' }
    await ctx.session.prepare('c1', 1, builtin, CLIP)
    expect(ctx.reports).toEqual([
      { commandId: 'c1', roundNumber: 1, status: 'error', errorCode: 'unsupported_track' },
    ])
    expect(ctx.fake.calls).toHaveLength(0)

    ctx.fake.on('GET', `${API}/me/player/devices`, () => devices())
    await ctx.session.prepare('c2', 1, TRACK, CLIP)
    expect(ctx.reports[1]).toEqual({
      commandId: 'c2',
      roundNumber: 1,
      status: 'error',
      errorCode: 'no_device',
    })
  })

  it('reports not_authorized when the room has no connected account', async () => {
    const ctx = setup({ tokens: null })
    await ctx.session.prepare('c1', 1, TRACK, CLIP)
    expect(ctx.reports).toEqual([
      { commandId: 'c1', roundNumber: 1, status: 'error', errorCode: 'not_authorized' },
    ])
  })

  it('plays at the scheduled time from the clip position and confirms via player state', async () => {
    const ctx = setup({ preferredDeviceName: 'Living Room' })
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on(
      'GET',
      `${API}/me/player`,
      () => player(false, 0),
      () => player(true, 62_300),
    )
    const start = ctx.clock.time
    await ctx.session.play('c2', 1, start + 400, 2_000)

    expect(ctx.clock.sleeps[0]).toBe(400)
    const [put] = ctx.fake.calledWith('PUT', `${API}/me/player/play`)
    expect(put!.url.searchParams.get('device_id')).toBe('dev-speaker')
    expect(JSON.parse(put!.body!)).toEqual({ uris: [URI], position_ms: 62_000 })
    expect(ctx.reports.at(-1)).toEqual({
      commandId: 'c2',
      roundNumber: 1,
      status: 'playing',
      positionMs: 2_300,
    })
  })

  it('never reports playing when the player does not confirm it', async () => {
    const ctx = setup()
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () =>
      player(true, 1_000, 'spotify:track:somethingElse00000000'),
    )
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    expect(ctx.reports.map((r) => r.status)).toEqual(['ready', 'error'])
    expect(ctx.reports.at(-1)!.errorCode).toBe('playback_not_confirmed')
  })

  it('maps Premium, device and rate-limit failures to stable error codes', async () => {
    const cases: Array<[() => Response, string]> = [
      [
        () =>
          json(403, {
            error: { status: 403, message: 'Premium required', reason: 'PREMIUM_REQUIRED' },
          }),
        'premium_required',
      ],
      [
        () =>
          json(404, {
            error: { status: 404, message: 'No active device', reason: 'NO_ACTIVE_DEVICE' },
          }),
        'no_device',
      ],
      [() => json(429, {}, { 'Retry-After': '60' }), 'rate_limited'],
      [() => json(500, {}), 'provider_error'],
    ]
    for (const [response, code] of cases) {
      const ctx = setup()
      await prepared(ctx)
      ctx.fake.on('PUT', `${API}/me/player/play`, response)
      await ctx.session.play('c2', 1, ctx.clock.time, 0)
      expect(ctx.reports.at(-1), code).toEqual({
        commandId: 'c2',
        roundNumber: 1,
        status: 'error',
        errorCode: code,
      })
    }
  })

  it('reports not_prepared for a play without a prepared round', async () => {
    const ctx = setup()
    await ctx.session.play('c1', 3, ctx.clock.time, 0)
    expect(ctx.reports).toEqual([
      { commandId: 'c1', roundNumber: 3, status: 'error', errorCode: 'not_prepared' },
    ])
  })

  it('pauses and reports the clip-relative position', async () => {
    const ctx = setup()
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () => player(true, 60_100))
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    ctx.fake.on('PUT', `${API}/me/player/pause`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () => player(false, 64_500))
    await ctx.session.pause('c3', 1)
    expect(ctx.reports.at(-1)).toEqual({
      commandId: 'c3',
      roundNumber: 1,
      status: 'paused',
      positionMs: 4_500,
    })
    expect(
      ctx.fake.calledWith('PUT', `${API}/me/player/pause`)[0]!.url.searchParams.get('device_id'),
    ).toBe('dev-phone')
  })

  it('stops without API calls when nothing was started', async () => {
    const ctx = setup()
    await prepared(ctx)
    await ctx.session.stop('c2', 1)
    expect(ctx.reports.at(-1)).toEqual({ commandId: 'c2', roundNumber: 1, status: 'stopped' })
    expect(ctx.fake.calledWith('PUT', `${API}/me/player/pause`)).toHaveLength(0)
  })

  it('lets a newer command supersede a play that is still being confirmed', async () => {
    const ctx = setup()
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    let release: (r: Response) => void = () => undefined
    const pending = new Promise<Response>((resolve) => {
      release = resolve
    })
    ctx.fake.on(
      'GET',
      `${API}/me/player`,
      () => pending,
      () => player(false, 61_000),
    )
    const play = ctx.session.play('c2', 1, ctx.clock.time, 0)
    await vi.waitFor(() => expect(ctx.fake.calledWith('GET', `${API}/me/player`)).toHaveLength(1))
    ctx.fake.on('PUT', `${API}/me/player/pause`, () => noContent())
    const pause = ctx.session.pause('c3', 1)
    release(player(true, 60_200))
    await Promise.all([play, pause])
    expect(ctx.reports.map((r) => `${r.commandId}:${r.status}`)).toEqual(['c1:ready', 'c3:paused'])
  })

  it('dispose pauses a started track and silences later reports', async () => {
    const ctx = setup()
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () => player(true, 60_000))
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    ctx.fake.on('PUT', `${API}/me/player/pause`, () => noContent())
    await ctx.session.dispose()
    expect(ctx.fake.calledWith('PUT', `${API}/me/player/pause`)).toHaveLength(1)
    const count = ctx.reports.length
    await ctx.session.prepare('c9', 2, TRACK, CLIP)
    expect(ctx.reports).toHaveLength(count)
  })
})
