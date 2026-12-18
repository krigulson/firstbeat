import type { PlaybackObservation } from '@firstbeat/music-provider'
import type { ClipWindow, Track } from '@firstbeat/shared'
import { describe, expect, it, vi } from 'vitest'
import { createSpotifyPlaybackProvider, parseSpotifyTrack } from '../src'
import type { SpotifyAccessTokenSource, SpotifyCallFailure } from '../src'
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
  const failures: SpotifyCallFailure[] = []
  const provider = createSpotifyPlaybackProvider({
    config: enabledConfig(),
    tokensForRoom: () => (options.tokens === undefined ? staticTokens('token-1') : options.tokens),
    fetch: fake.fetch,
    now: clock.now,
    sleep: clock.sleep,
    preferredDeviceName: options.preferredDeviceName,
    onError: (f) => failures.push(f),
    confirmTimeoutMs: 2_000,
    pollIntervalMs: 500,
  })
  const session = provider.createSession({ roomId: 'room-1', report: (o) => reports.push(o) })
  return { fake, clock, reports, failures, provider, session }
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

  it('prepare rejects non-Spotify tracks without a Spotify match and reports missing devices', async () => {
    const ctx = setup()
    const builtin: Track = { ...TRACK, id: 'builtin:x', provider: 'builtin' }
    ctx.fake.on('GET', `${API}/search`, () =>
      json(200, { tracks: { items: [spotifyTrackJson({ name: 'Another One Bites the Dust' })] } }),
    )
    await ctx.session.prepare('c1', 1, builtin, CLIP)
    expect(ctx.reports).toEqual([
      { commandId: 'c1', roundNumber: 1, status: 'error', errorCode: 'unsupported_track' },
    ])
    // Two search attempts (free text, then field filters); never a device or player call.
    expect(ctx.fake.calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      'GET /v1/search',
      'GET /v1/search',
    ])
    ctx.fake.calls.length = 0

    ctx.fake.on('GET', `${API}/me/player/devices`, () => devices())
    await ctx.session.prepare('c2', 1, TRACK, CLIP)
    expect(ctx.fake.calls.map((c) => c.url.pathname)).toEqual(['/v1/me/player/devices'])
    expect(ctx.reports[1]).toEqual({
      commandId: 'c2',
      roundNumber: 1,
      status: 'error',
      errorCode: 'no_device',
    })
  })

  it('finds the Spotify recording of a built-in track and keeps the clip inside it', async () => {
    const ctx = setup()
    const builtin: Track = {
      ...TRACK,
      id: 'builtin:queen-bohemian-rhapsody',
      provider: 'builtin',
      providerTrackId: 'queen-bohemian-rhapsody',
      title: 'Bohemian Rhapsody',
      titleAliases: [],
      durationMs: 600_000, // catalog estimate, longer than the recording
    }
    const live = spotifyTrackJson({ id: 'LiveLiveLiveLiveLive01', name: 'Bohemian Rhapsody - Live Aid' })
    const studio = spotifyTrackJson({ duration_ms: 70_000 })
    ctx.fake.on('GET', `${API}/search`, () => json(200, { tracks: { items: [live, studio] } }))
    ctx.fake.on('GET', `${API}/me/player/devices`, () => devices(phone))
    await ctx.session.prepare('c1', 1, builtin, CLIP)
    expect(ctx.reports).toEqual([{ commandId: 'c1', roundNumber: 1, status: 'ready' }])
    const [search] = ctx.fake.calledWith('GET', `${API}/search`)
    expect(search!.url.searchParams.get('q')).toBe('Bohemian Rhapsody Queen')
    // market=from_token is refused for our scopes (403 Insufficient client scope).
    expect(search!.url.searchParams.has('market')).toBe(false)

    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () => player(true, 57_000))
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    const [put] = ctx.fake.calledWith('PUT', `${API}/me/player/play`)
    // The studio recording (not the live one); clip moved from 60 s to 70 - 10 - 3 = 57 s.
    expect(JSON.parse(put!.body!)).toEqual({ uris: [URI], position_ms: 57_000 })
    expect(ctx.reports.at(-1)).toMatchObject({ status: 'playing', positionMs: 0 })

    // The match is cached for the session: preparing again does not search again.
    await ctx.session.prepare('c3', 2, builtin, CLIP)
    expect(ctx.fake.calledWith('GET', `${API}/search`)).toHaveLength(1)
  })

  it('does not fall back to another device when the picked one is gone', async () => {
    const fake = new FakeFetch()
    const reports: PlaybackObservation[] = []
    const provider = createSpotifyPlaybackProvider({
      config: enabledConfig(),
      tokensForRoom: () => staticTokens('token-1'),
      preferredDeviceIdForRoom: () => 'dev-tv-asleep',
      fetch: fake.fetch,
    })
    const session = provider.createSession({ roomId: 'room-1', report: (o) => reports.push(o) })
    fake.on('GET', `${API}/me/player/devices`, () => devices(speaker, phone))
    await session.prepare('c1', 1, TRACK, CLIP)
    expect(reports).toEqual([{ commandId: 'c1', roundNumber: 1, status: 'error', errorCode: 'picked_device_missing' }])
    expect(fake.calledWith('PUT', `${API}/me/player/play`)).toHaveLength(0)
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

  it('seeks to the clip when the device ignored position_ms and started from the beginning', async () => {
    const ctx = setup({ preferredDeviceName: 'Living Room' })
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/seek`, () => noContent())
    ctx.fake.on(
      'GET',
      `${API}/me/player`,
      () => player(true, 400), // started at 0:00 despite position_ms
      () => player(true, 60_300), // after the seek
    )
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    const [seek] = ctx.fake.calledWith('PUT', `${API}/me/player/seek`)
    expect(seek!.url.searchParams.get('position_ms')).toBe('60000')
    expect(seek!.url.searchParams.get('device_id')).toBe('dev-speaker')
    expect(ctx.reports.at(-1)).toEqual({ commandId: 'c2', roundNumber: 1, status: 'playing', positionMs: 300 })
  })

  it('does not seek when the device started at the clip position', async () => {
    const ctx = setup()
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () => player(true, 60_200))
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    expect(ctx.fake.calledWith('PUT', `${API}/me/player/seek`)).toHaveLength(0)
  })

  it('cues the clip silently during prepare (volume 0, seek, pause, volume back) and then only resumes', async () => {
    const ctx = setup()
    const mac = { id: 'dev-mac', name: 'MacBook', is_active: true, is_restricted: false, type: 'Computer', supports_volume: true, volume_percent: 65 }
    ctx.fake.on('GET', `${API}/me/player/devices`, () => devices(mac))
    ctx.fake.on('PUT', `${API}/me/player/volume`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/seek`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/pause`, () => noContent())
    ctx.fake.on(
      'GET',
      `${API}/me/player`,
      () => player(true, 300), // the desktop app ignored position_ms (silent: volume is 0)
      () => player(false, 60_000), // paused at the clip
    )
    await ctx.session.prepare('c1', 1, TRACK, CLIP)
    expect(ctx.reports).toEqual([{ commandId: 'c1', roundNumber: 1, status: 'ready' }])
    const steps = ctx.fake.calls.map((c) => `${c.method} ${c.url.pathname.replace('/v1/me/player', '')}${c.url.searchParams.get('volume_percent') ? `=${c.url.searchParams.get('volume_percent')}` : ''}`)
    expect(steps).toEqual(['GET /devices', 'PUT /volume=0', 'PUT /play', 'GET ', 'PUT /seek', 'PUT /pause', 'GET ', 'PUT /volume=65'])

    // The synchronized start only resumes (no uris): nothing restarts from 0:00, no audible jump.
    ctx.fake.calls.length = 0
    ctx.fake.on('GET', `${API}/me/player`, () => player(false, 60_000), () => player(true, 60_100))
    await ctx.session.play('c2', 1, ctx.clock.time + 400, 0)
    const play = ctx.fake.calledWith('PUT', `${API}/me/player/play`)
    expect(play).toHaveLength(1)
    expect(play[0]!.body).toBeNull()
    expect(ctx.fake.calledWith('PUT', `${API}/me/player/seek`)).toHaveLength(0)
    expect(ctx.reports.at(-1)).toEqual({ commandId: 'c2', roundNumber: 1, status: 'playing', positionMs: 100 })
  })

  it('restores the volume even when the pre-roll fails, and then plays the normal way', async () => {
    const ctx = setup()
    const mac = { id: 'dev-mac', name: 'MacBook', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 40 }
    ctx.fake.on('GET', `${API}/me/player/devices`, () => devices(mac))
    ctx.fake.on('PUT', `${API}/me/player/volume`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/play`, () => json(502, { error: { status: 502, message: 'Bad gateway' } }))
    ctx.fake.on('PUT', `${API}/me/player/pause`, () => noContent())
    await ctx.session.prepare('c1', 1, TRACK, CLIP)
    expect(ctx.reports).toEqual([{ commandId: 'c1', roundNumber: 1, status: 'ready' }])
    const volumes = ctx.fake.calledWith('PUT', `${API}/me/player/volume`).map((c) => c.url.searchParams.get('volume_percent'))
    expect(volumes).toEqual(['0', '40'])
  })

  it('resumes a clip paused mid-way (buzz) from the same spot instead of restarting the track', async () => {
    const ctx = setup({ preferredDeviceName: 'Living Room' })
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/pause`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () => player(true, 60_100))
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    ctx.fake.on('GET', `${API}/me/player`, () => player(false, 64_000))
    await ctx.session.pause('c3', 1)
    ctx.fake.calls.length = 0
    ctx.fake.on('GET', `${API}/me/player`, () => player(false, 64_000), () => player(true, 64_050))
    await ctx.session.play('c4', 1, ctx.clock.time, 4_000)
    const [resume] = ctx.fake.calledWith('PUT', `${API}/me/player/play`)
    expect(resume!.body).toBeNull()
    expect(ctx.reports.at(-1)).toMatchObject({ status: 'playing', positionMs: 4_050 })
  })

  it('plays on at the reveal: resumes a paused song, leaves a running one alone', async () => {
    const ctx = setup({ preferredDeviceName: 'Living Room' })
    await prepared(ctx)
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    // Paused on our song (after a buzz): plain resume, no restart.
    ctx.fake.on('GET', `${API}/me/player`, () => player(false, 64_000))
    await ctx.session.playOn!('c2', 1, ctx.clock.time, 4_000)
    const [resume] = ctx.fake.calledWith('PUT', `${API}/me/player/play`)
    expect(resume!.body).toBeNull()
    expect(ctx.reports.at(-1)).toEqual({ commandId: 'c2', roundNumber: 1, status: 'playing' })
    // Already playing our song: nothing to do.
    ctx.fake.calls.length = 0
    ctx.fake.on('GET', `${API}/me/player`, () => player(true, 70_000))
    await ctx.session.playOn!('c3', 1, ctx.clock.time, 10_000)
    expect(ctx.fake.calledWith('PUT', `${API}/me/player/play`)).toHaveLength(0)
    // Another round's command is ignored.
    await ctx.session.playOn!('c4', 7, ctx.clock.time, 0)
    expect(ctx.reports.at(-1)!.commandId).toBe('c3')
  })

  it('fades a played-on song out, pauses, and restores the volume', async () => {
    const ctx = setup()
    const mac = { id: 'dev-mac', name: 'MacBook', is_active: true, is_restricted: false, supports_volume: true, volume_percent: 50 }
    ctx.fake.on('GET', `${API}/me/player/devices`, () => devices(mac))
    ctx.fake.on('PUT', `${API}/me/player/volume`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/play`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/seek`, () => noContent())
    ctx.fake.on('PUT', `${API}/me/player/pause`, () => noContent())
    ctx.fake.on('GET', `${API}/me/player`, () => player(true, 60_000), () => player(false, 60_000))
    await ctx.session.prepare('c1', 1, TRACK, CLIP)
    ctx.fake.on('GET', `${API}/me/player`, () => player(false, 60_000), () => player(true, 60_100))
    await ctx.session.play('c2', 1, ctx.clock.time, 0)
    ctx.fake.calls.length = 0
    ctx.fake.on('GET', `${API}/me/player`, () => player(false, 75_000))
    await ctx.session.stop('c3', 1, { fadeOut: true })
    const volumes = ctx.fake.calledWith('PUT', `${API}/me/player/volume`).map((c) => c.url.searchParams.get('volume_percent'))
    expect(volumes).toEqual(['40', '30', '20', '10', '50'])
    expect(ctx.fake.calledWith('PUT', `${API}/me/player/pause`).length).toBeGreaterThanOrEqual(1)
    expect(ctx.reports.at(-1)).toMatchObject({ commandId: 'c3', status: 'stopped' })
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
      [() => json(500, {}), 'spotify_unavailable'],
      [() => json(418, {}), 'provider_error'],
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

  it('maps 403, 400, 5xx and network failures to specific codes and reports the details', async () => {
    const ctx = setup()
    const forbidden = () =>
      json(403, { error: { status: 403, message: 'Check settings on developer.spotify.com/dashboard, the user may not be registered.' } })
    ctx.fake.on('GET', `${API}/me/player/devices`, forbidden)
    await ctx.session.prepare('c1', 1, TRACK, CLIP)
    expect(ctx.reports.at(-1)).toMatchObject({ status: 'error', errorCode: 'forbidden' })
    expect(ctx.failures.at(-1)).toEqual({
      operation: 'prepare',
      errorCode: 'forbidden',
      status: 403,
      reason: null,
      message: 'Spotify GET /me/player/devices failed: Check settings on developer.spotify.com/dashboard, the user may not be registered.',
    })
    // Never a token in the logged details.
    expect(JSON.stringify(ctx.failures)).not.toContain('token-1')

    ctx.fake.on('GET', `${API}/me/player/devices`, () => json(400, { error: { status: 400, message: 'Bad search' } }))
    await ctx.session.prepare('c2', 1, TRACK, CLIP)
    expect(ctx.reports.at(-1)).toMatchObject({ errorCode: 'bad_request' })

    ctx.fake.on('GET', `${API}/me/player/devices`, () => json(503, {}))
    await ctx.session.prepare('c3', 1, TRACK, CLIP)
    expect(ctx.reports.at(-1)).toMatchObject({ errorCode: 'spotify_unavailable' })

    ctx.fake.on('GET', `${API}/me/player/devices`, () => {
      throw new TypeError('fetch failed')
    })
    await ctx.session.prepare('c4', 1, TRACK, CLIP)
    expect(ctx.reports.at(-1)).toMatchObject({ errorCode: 'network_error' })
    expect(ctx.failures.at(-1)).toMatchObject({ status: 0, errorCode: 'network_error' })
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
