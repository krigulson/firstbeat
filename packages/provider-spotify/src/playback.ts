/**
 * Spotify Connect playback (gated): the server remote-controls a Spotify device (phone, speaker,
 * desktop app) of the connected Premium account.
 *
 * Endpoints: GET /me/player/devices, PUT /me/player/play {uris, position_ms} ?device_id,
 * PUT /me/player/seek (devices that ignore position_ms),
 * PUT /me/player/pause ?device_id, GET /me/player (state polling), and GET /search to find the
 * Spotify recording of a built-in or custom track (see resolve.ts).
 *
 * A 2xx from a player command only means Spotify accepted it ("the order of execution is not
 * guaranteed" across Player endpoints). Playback is reported as `playing` only after GET /me/player
 * shows the expected track playing. Even that cannot prove the room hears it (muted/disconnected
 * speaker), which is why the game keeps a host "skip round" control.
 *
 * Commands never throw: outcomes are reported through `context.report` (status 'error' with a
 * stable errorCode). A newer command supersedes an older one still waiting for confirmation.
 */
import type { ClipWindow, Track } from '@firstbeat/shared'
import type {
  PlaybackCapabilities,
  PlaybackObservation,
  ProviderAvailability,
  ServerPlaybackProvider,
  ServerPlaybackSession,
  ServerPlaybackSessionContext,
} from '@firstbeat/music-provider'
import { createSpotifyApiClient } from './api-client'
import type { SpotifyApiClient } from './api-client'
import type { SpotifyAccessTokenSource } from './auth'
import { assertSpotifyEnabled, spotifyAvailability } from './config'
import type { SpotifyConfig } from './config'
import { SpotifyApiError, SpotifyAuthError } from './errors'
import { spotifyTrackIdOf } from './mapping'
import { fitClipStartMs, resolveSpotifyTrack } from './resolve'
import type { ResolvedSpotifyTrack, SpotifyResolveCache } from './resolve'
import { defaultSleep, isRecord } from './util'

/** How far the device's position may be from the clip position before FIRSTBEAT seeks. */
export /** Fade-out of a played-on song: 5 volume steps, 400 ms apart (D-024). */
const FADE_STEPS = 5
const FADE_STEP_MS = 400
const SEEK_TOLERANCE_MS = 3_000

export const SPOTIFY_PLAYBACK_CAPABILITIES: Readonly<PlaybackCapabilities> = Object.freeze({
  mode: 'spotify',
  execution: 'server_api',
  isRealAudio: true,
  startAtPosition: true,
  pauseResume: true,
  seek: true,
  requiresUserAuth: true,
  requiresPremium: true,
}) as Readonly<PlaybackCapabilities>

/** Stable error codes reported in PlaybackObservation.errorCode. */
export type SpotifyPlaybackErrorCode =
  | 'not_authorized'
  | 'premium_required'
  | 'no_device'
  | 'rate_limited'
  | 'unsupported_track'
  | 'not_prepared'
  | 'playback_not_confirmed'
  /** 403 without a more specific reason (e.g. account not allowed for this app, or no Premium). */
  | 'forbidden'
  /** 400: Spotify rejected the request. */
  | 'bad_request'
  /** 5xx from Spotify. */
  | 'spotify_unavailable'
  /** The server could not reach Spotify. */
  | 'network_error'
  /** The device the host picked is not available (no fallback to another device). */
  | 'picked_device_missing'
  | 'provider_error'

/** Details of a failed Spotify call for the server log. Never contains tokens. */
export interface SpotifyCallFailure {
  operation: 'prepare' | 'play' | 'play_on' | 'pause' | 'stop' | 'availability' | 'device_lookup'
  errorCode: SpotifyPlaybackErrorCode
  /** HTTP status (0 = network failure), or null for non-HTTP errors. */
  status: number | null
  /** Spotify's `error.reason`, if any. */
  reason: string | null
  /** Spotify's error message or the local error message. */
  message: string
}

export interface SpotifyPlaybackDeps {
  config: SpotifyConfig
  /** Token source of the account controlling the room's speaker (normally the host's), or null. */
  tokensForRoom: (roomId: string) => SpotifyAccessTokenSource | null
  fetch?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /**
   * Preferred Spotify Connect device name (case-insensitive); otherwise the active device.
   * Defaults to SPOTIFY_DEVICE_NAME (config.deviceName).
   */
  preferredDeviceName?: string
  /** Called for every failed Spotify call (for the server log). */
  onError?: (failure: SpotifyCallFailure) => void
  /** Shared resolution memo (e.g. with the Auto DJ playability check); else per session. */
  resolveCache?: SpotifyResolveCache
  /** The Spotify Connect device the host picked for a room (by id), if any. */
  preferredDeviceIdForRoom?: (roomId: string) => string | null
  /** How long to wait for GET /me/player to confirm a play/pause (default 4 s). */
  confirmTimeoutMs?: number
  /** Polling interval while confirming (default 500 ms). */
  pollIntervalMs?: number
}

export interface SpotifyDevice {
  id: string
  name: string
  /** Spotify device type, e.g. "Computer", "Smartphone", "Speaker". */
  type: string | null
  isActive: boolean
  isRestricted: boolean
  /** The device accepts volume changes (needed for the silent pre-roll). */
  supportsVolume: boolean
  volumePercent: number | null
}

interface PlayerState {
  isPlaying: boolean
  progressMs: number | null
  itemUri: string | null
}

interface Prepared {
  roundNumber: number
  uri: string
  clipStartMs: number
  deviceId: string
  /**
   * The track is loaded and paused at the right place on the device (silent pre-roll, or a pause
   * mid-clip): `play` only has to resume, so nothing is heard from the wrong position.
   */
  cued: boolean
}

type Confirmation =
  { kind: 'confirmed'; state: PlayerState | null } | { kind: 'superseded' } | { kind: 'timeout' }

/** Spotify Connect devices of the connected account. */
export async function listSpotifyDevices(client: SpotifyApiClient): Promise<SpotifyDevice[]> {
  const body = await client.request('GET', '/me/player/devices')
  const list = isRecord(body) && Array.isArray(body.devices) ? body.devices : []
  return list.flatMap((d) =>
    isRecord(d) && typeof d.id === 'string' && d.id
      ? [
          {
            id: d.id,
            name: typeof d.name === 'string' ? d.name : '',
            type: typeof d.type === 'string' ? d.type : null,
            isActive: d.is_active === true,
            isRestricted: d.is_restricted === true,
            supportsVolume: d.supports_volume === true,
            volumePercent: typeof d.volume_percent === 'number' ? d.volume_percent : null,
          },
        ]
      : [],
  )
}

/**
 * The device to play on: the one the host picked (by id), else SPOTIFY_DEVICE_NAME, else the active
 * one, else the first usable one. Restricted devices never accept Web API commands.
 *
 * A host's pick is binding: if that device is gone (e.g. a TV's Spotify app was put to sleep), there
 * is NO fallback — the music must not silently start somewhere else. The caller reports
 * `picked_device_missing` instead.
 */
export function chooseSpotifyDevice(
  devices: readonly SpotifyDevice[],
  preferredName: string | null | undefined,
  preferredId?: string | null,
): SpotifyDevice | null {
  const usable = devices.filter((d) => !d.isRestricted)
  if (preferredId) return usable.find((d) => d.id === preferredId) ?? null
  const preferred = preferredName?.trim().toLowerCase()
  return (
    (preferred ? usable.find((d) => d.name.trim().toLowerCase() === preferred) : undefined) ??
    usable.find((d) => d.isActive) ??
    usable[0] ??
    null
  )
}

type DeviceFailure =
  | 'no_device'
  | 'picked_device_missing'
  | 'not_authorized'
  | 'premium_required'
  | 'rate_limited'
  | 'forbidden'
  | 'error'

export type SpotifyDeviceStatus =
  | { status: 'ok'; name: string; type: string | null }
  | { status: DeviceFailure }

export type SpotifyDeviceList =
  | { status: 'ok'; devices: SpotifyDevice[]; chosenId: string | null }
  | { status: Exclude<DeviceFailure, 'no_device' | 'picked_device_missing'> }

type DeviceDeps = Pick<
  SpotifyPlaybackDeps,
  'config' | 'tokensForRoom' | 'fetch' | 'sleep' | 'preferredDeviceName' | 'preferredDeviceIdForRoom' | 'onError'
>

function deviceFailure(deps: DeviceDeps, err: unknown): DeviceFailure {
  const failure = describeFailure('device_lookup', err)
  deps.onError?.(failure)
  const code = failure.errorCode
  return code === 'not_authorized' || code === 'premium_required' || code === 'rate_limited' || code === 'no_device' || code === 'forbidden'
    ? code
    : 'error'
}

/**
 * The account's Spotify Connect devices and the one a room's playback would use (for the host's
 * setup card). Throws unless gameplay is explicitly enabled, like every other factory.
 */
export function createSpotifyDevices(deps: DeviceDeps): {
  lookup(roomId: string): Promise<SpotifyDeviceStatus>
  list(roomId: string): Promise<SpotifyDeviceList>
} {
  assertSpotifyEnabled(deps.config)
  const preferredName = deps.preferredDeviceName ?? deps.config.deviceName
  const fetchDevices = async (roomId: string) => {
    const tokens = deps.tokensForRoom(roomId)
    if (!tokens) return null
    const client = createSpotifyApiClient({ tokens, fetch: deps.fetch, sleep: deps.sleep })
    const devices = await listSpotifyDevices(client)
    return { devices, chosen: chooseSpotifyDevice(devices, preferredName, deps.preferredDeviceIdForRoom?.(roomId)) }
  }
  return {
    async lookup(roomId) {
      try {
        const res = await fetchDevices(roomId)
        if (!res) return { status: 'not_authorized' }
        if (res.chosen) return { status: 'ok', name: res.chosen.name, type: res.chosen.type }
        return { status: deps.preferredDeviceIdForRoom?.(roomId) ? 'picked_device_missing' : 'no_device' }
      } catch (err) {
        return { status: deviceFailure(deps, err) }
      }
    },
    async list(roomId) {
      try {
        const res = await fetchDevices(roomId)
        if (!res) return { status: 'not_authorized' }
        return { status: 'ok', devices: res.devices, chosenId: res.chosen?.id ?? null }
      } catch (err) {
        const code = deviceFailure(deps, err)
        return { status: code === 'no_device' || code === 'picked_device_missing' ? 'error' : code }
      }
    },
  }
}

/** @deprecated use createSpotifyDevices(...).lookup */
export function createSpotifyDeviceLookup(deps: DeviceDeps): (roomId: string) => Promise<SpotifyDeviceStatus> {
  return createSpotifyDevices(deps).lookup
}

/** Throws SpotifyGameplayDisabledError / SpotifyNotConfiguredError unless explicitly enabled. */
export function createSpotifyPlaybackProvider(deps: SpotifyPlaybackDeps): ServerPlaybackProvider {
  assertSpotifyEnabled(deps.config)
  const config = deps.config
  return {
    mode: 'spotify',
    capabilities: { ...SPOTIFY_PLAYBACK_CAPABILITIES },
    // Provider-level: policy/config only. Account and device checks happen per session.
    availability: async () => spotifyAvailability(config),
    createSession: (context) => createSession(deps, context),
  }
}

function createSession(
  deps: SpotifyPlaybackDeps,
  context: ServerPlaybackSessionContext,
): ServerPlaybackSession {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? defaultSleep
  const confirmTimeoutMs = deps.confirmTimeoutMs ?? 4_000
  const pollIntervalMs = deps.pollIntervalMs ?? 500
  const tokens = deps.tokensForRoom(context.roomId)
  const api: SpotifyApiClient | null = tokens
    ? createSpotifyApiClient({ tokens, fetch: deps.fetch, sleep })
    : null

  let generation = 0
  let disposed = false
  let prepared: Prepared | null = null
  let started = false
  let queue: Promise<void> = Promise.resolve()
  const preferredDeviceName = deps.preferredDeviceName ?? deps.config.deviceName
  /** Non-Spotify track id → Spotify recording (null = no match), per session. */
  const resolved: SpotifyResolveCache = deps.resolveCache ?? new Map<string, ResolvedSpotifyTrack | null>()
  const chooseDevice = (devices: readonly SpotifyDevice[]) =>
    chooseSpotifyDevice(devices, preferredDeviceName, deps.preferredDeviceIdForRoom?.(context.roomId))
  const listDevices = listSpotifyDevices

  const report = (o: PlaybackObservation) => {
    if (!disposed) context.report(o)
  }

  /** Supersedes older commands immediately, then runs `op` after previously queued commands. */
  function enqueue(
    operation: SpotifyCallFailure['operation'],
    commandId: string,
    roundNumber: number,
    op: (gen: number) => Promise<void>,
  ): Promise<void> {
    const gen = ++generation
    const run = async () => {
      if (disposed || gen !== generation) return
      try {
        await op(gen)
      } catch (err) {
        const failure = describeFailure(operation, err)
        deps.onError?.(failure)
        if (gen === generation)
          report({ commandId, roundNumber, status: 'error', errorCode: failure.errorCode })
      }
    }
    queue = queue.then(run, run)
    return queue
  }

  async function playerState(client: SpotifyApiClient): Promise<PlayerState | null> {
    const body = await client.request('GET', '/me/player')
    if (!isRecord(body)) return null
    const item = isRecord(body.item) ? body.item : null
    return {
      isPlaying: body.is_playing === true,
      progressMs: typeof body.progress_ms === 'number' ? body.progress_ms : null,
      itemUri: item && typeof item.uri === 'string' ? item.uri : null,
    }
  }

  async function confirm(
    client: SpotifyApiClient,
    gen: number,
    predicate: (s: PlayerState | null) => boolean,
  ): Promise<Confirmation> {
    const deadline = now() + confirmTimeoutMs
    for (;;) {
      if (disposed || gen !== generation) return { kind: 'superseded' }
      const state = await playerState(client)
      if (disposed || gen !== generation) return { kind: 'superseded' }
      if (predicate(state)) return { kind: 'confirmed', state }
      if (now() >= deadline) return { kind: 'timeout' }
      await sleep(pollIntervalMs)
    }
  }

  function requireApi(): SpotifyApiClient {
    if (!api)
      throw new SpotifyApiError(
        401,
        'NOT_AUTHORIZED',
        'No Spotify account connected for this room.',
      )
    return api
  }

  /** Volume 0 → play at the clip start → seek if needed → pause → volume back. True when cued. */
  async function silentPreRoll(
    client: SpotifyApiClient,
    gen: number,
    target: Prepared,
    restoreVolume: number,
  ): Promise<boolean> {
    const volume = (percent: number) =>
      client.request('PUT', '/me/player/volume', {
        query: { volume_percent: percent, device_id: target.deviceId },
      })
    let cued = false
    try {
      await volume(0)
      await client.request('PUT', '/me/player/play', {
        query: { device_id: target.deviceId },
        body: { uris: [target.uri], position_ms: target.clipStartMs },
      })
      const playing = await confirm(client, gen, (s) => s != null && s.isPlaying && s.itemUri === target.uri)
      if (playing.kind !== 'confirmed') return false
      const at = playing.state?.progressMs
      if (at != null && Math.abs(at - target.clipStartMs) > SEEK_TOLERANCE_MS) {
        await client.request('PUT', '/me/player/seek', {
          query: { position_ms: target.clipStartMs, device_id: target.deviceId },
        })
      }
      await client.request('PUT', '/me/player/pause', { query: { device_id: target.deviceId } })
      const paused = await confirm(client, gen, (s) => s == null || !s.isPlaying)
      cued = paused.kind === 'confirmed'
      return cued
    } catch (err) {
      deps.onError?.(describeFailure('prepare', err))
      if (!cued) {
        await client
          .request('PUT', '/me/player/pause', { query: { device_id: target.deviceId } })
          .catch(() => undefined)
      }
      return false
    } finally {
      // Never leave the speaker muted (one retry).
      await volume(restoreVolume).catch(() => volume(restoreVolume).catch(() => undefined))
    }
  }

  /**
   * Lowers the device volume in steps (~2 s) while our song plays, pauses, then restores the volume —
   * always, even if superseded meanwhile, so the speaker is never left quiet. Best effort.
   */
  async function fadeOutThenPause(gen: number): Promise<void> {
    const target = prepared
    if (!started || !target || !api) return
    const client = api
    const device = (await listDevices(client).catch(() => [])).find((d) => d.id === target.deviceId)
    if (!device?.supportsVolume || device.volumePercent == null || device.volumePercent === 0) return
    const original = device.volumePercent
    const setVolume = (percent: number) =>
      client.request('PUT', '/me/player/volume', {
        query: { volume_percent: Math.round(percent), device_id: target.deviceId },
      })
    try {
      for (let step = FADE_STEPS - 1; step >= 1; step--) {
        if (disposed || gen !== generation) return
        await setVolume((original * step) / FADE_STEPS)
        await sleep(FADE_STEP_MS)
      }
      await client.request('PUT', '/me/player/pause', { query: { device_id: target.deviceId } }).catch(() => undefined)
    } catch (err) {
      deps.onError?.(describeFailure('stop', err))
    } finally {
      await setVolume(original).catch(() => setVolume(original).catch(() => undefined))
    }
  }

  async function pauseCommand(
    commandId: string,
    roundNumber: number,
    gen: number,
    status: 'paused' | 'stopped',
  ) {
    const client = requireApi()
    const target = prepared
    if (started && target) {
      try {
        await client.request('PUT', '/me/player/pause', { query: { device_id: target.deviceId } })
      } catch (err) {
        // Pausing an already paused player is rejected by Spotify; the state check below decides.
        if (!(err instanceof SpotifyApiError) || (err.status !== 403 && err.status !== 404))
          throw err
      }
      const result = await confirm(client, gen, (s) => s == null || !s.isPlaying)
      if (result.kind === 'superseded') return
      if (result.kind === 'timeout') {
        report({ commandId, roundNumber, status: 'error', errorCode: 'playback_not_confirmed' })
        return
      }
      const progress = result.state?.progressMs
      const positionMs =
        progress != null && result.state?.itemUri === target.uri
          ? Math.max(0, progress - target.clipStartMs)
          : undefined
      // Paused on our track: a later resume continues from here without restarting it.
      target.cued = result.state?.itemUri === target.uri
      if (status === 'stopped') {
        started = false
        prepared = null
      }
      report({ commandId, roundNumber, status, ...(positionMs != null ? { positionMs } : {}) })
      return
    }
    if (status === 'stopped') prepared = null
    report({ commandId, roundNumber, status })
  }

  return {
    capabilities: { ...SPOTIFY_PLAYBACK_CAPABILITIES },

    async availability(): Promise<ProviderAvailability> {
      const base = spotifyAvailability(deps.config)
      if (!base.available) return base
      if (!api) return { available: false, reason: 'not_authorized' }
      try {
        const device = chooseDevice(await listDevices(api))
        return device ? { available: true } : { available: false, reason: 'no_device' }
      } catch (err) {
        const failure = describeFailure('availability', err)
        deps.onError?.(failure)
        const code = failure.errorCode
        if (code === 'not_authorized' || code === 'premium_required' || code === 'no_device') {
          return { available: false, reason: code }
        }
        return { available: false, reason: 'error', detail: code }
      }
    },

    prepare(commandId: string, roundNumber: number, track: Track, clip: ClipWindow): Promise<void> {
      return enqueue('prepare', commandId, roundNumber, async (gen) => {
        let id: string | null = null
        let durationMs = track.durationMs
        if (track.provider === 'spotify') {
          id = spotifyTrackIdOf(track.id)
        } else {
          // Built-in catalog or custom song: find the same recording on Spotify (server-side only).
          const client = requireApi()
          let match = resolved.get(track.id)
          if (match === undefined) {
            match = await resolveSpotifyTrack(client, track)
            resolved.set(track.id, match)
          }
          if (gen !== generation) return
          if (match) {
            id = match.id
            durationMs = match.durationMs ?? durationMs
          }
        }
        if (!id) {
          report({ commandId, roundNumber, status: 'error', errorCode: 'unsupported_track' })
          return
        }
        const client = requireApi()
        const device = chooseDevice(await listDevices(client))
        if (gen !== generation) return
        if (!device) {
          const picked = deps.preferredDeviceIdForRoom?.(context.roomId)
          report({ commandId, roundNumber, status: 'error', errorCode: picked ? 'picked_device_missing' : 'no_device' })
          return
        }
        prepared = {
          roundNumber,
          uri: `spotify:track:${id}`,
          clipStartMs: fitClipStartMs(clip, durationMs),
          deviceId: device.id,
          cued: false,
        }
        started = false
        // Some devices (e.g. the desktop app) ignore `position_ms` and start from the beginning, so
        // the clip would be heard jumping. Cue it silently now: volume 0, start at the clip, seek if
        // needed, pause, volume back. `play` then just resumes at the right place.
        if (device.supportsVolume && device.volumePercent != null) {
          const cued = await silentPreRoll(client, gen, prepared, device.volumePercent)
          if (gen !== generation) return
          prepared.cued = cued
        }
        report({ commandId, roundNumber, status: 'ready' })
      })
    },

    play(
      commandId: string,
      roundNumber: number,
      atServerTime: number,
      fromClipMs: number,
    ): Promise<void> {
      return enqueue('play', commandId, roundNumber, async (gen) => {
        const target = prepared
        if (!target || target.roundNumber !== roundNumber) {
          report({ commandId, roundNumber, status: 'error', errorCode: 'not_prepared' })
          return
        }
        const client = requireApi()
        const positionMs = target.clipStartMs + Math.max(0, Math.round(fromClipMs))
        // Cued (paused on our track): move it to the exact spot while still silent, then just resume.
        let resume = false
        if (target.cued) {
          const state = await playerState(client).catch(() => null)
          if (disposed || gen !== generation) return
          if (state && !state.isPlaying && state.itemUri === target.uri) {
            if (state.progressMs == null || Math.abs(state.progressMs - positionMs) > SEEK_TOLERANCE_MS) {
              await client.request('PUT', '/me/player/seek', {
                query: { position_ms: positionMs, device_id: target.deviceId },
              })
            }
            resume = true
          }
        }
        const wait = atServerTime - now()
        if (wait > 0) await sleep(wait)
        if (disposed || gen !== generation) return
        if (resume) {
          await client.request('PUT', '/me/player/play', { query: { device_id: target.deviceId } })
        } else {
          await client.request('PUT', '/me/player/play', {
            query: { device_id: target.deviceId },
            body: { uris: [target.uri], position_ms: positionMs },
          })
        }
        started = true
        let result = await confirm(
          client,
          gen,
          (s) => s != null && s.isPlaying && s.itemUri === target.uri,
        )
        if (result.kind === 'superseded') return
        if (result.kind === 'timeout') {
          report({ commandId, roundNumber, status: 'error', errorCode: 'playback_not_confirmed' })
          return
        }
        // Some Spotify Connect devices ignore `position_ms` and start the song from the beginning.
        // The clip must start where the game chose (not in the intro): seek there and check again.
        const startedAt = result.state?.progressMs
        if (startedAt != null && Math.abs(startedAt - positionMs) > SEEK_TOLERANCE_MS) {
          await client.request('PUT', '/me/player/seek', {
            query: { position_ms: positionMs, device_id: target.deviceId },
          })
          if (disposed || gen !== generation) return
          result = await confirm(
            client,
            gen,
            (s) => s != null && s.isPlaying && s.itemUri === target.uri && (s.progressMs ?? 0) >= positionMs - SEEK_TOLERANCE_MS,
          )
          if (result.kind === 'superseded') return
          if (result.kind === 'timeout') {
            report({ commandId, roundNumber, status: 'error', errorCode: 'playback_not_confirmed' })
            return
          }
        }
        const progress = result.state?.progressMs
        report({
          commandId,
          roundNumber,
          status: 'playing',
          positionMs:
            progress != null ? Math.max(0, progress - target.clipStartMs) : Math.max(0, fromClipMs),
        })
      })
    },

    pause(commandId: string, roundNumber: number): Promise<void> {
      return enqueue('pause', commandId, roundNumber, (gen) =>
        pauseCommand(commandId, roundNumber, gen, 'paused'),
      )
    },

    stop(commandId: string, roundNumber: number, options?: { fadeOut?: boolean }): Promise<void> {
      return enqueue('stop', commandId, roundNumber, async (gen) => {
        if (options?.fadeOut) await fadeOutThenPause(gen)
        await pauseCommand(commandId, roundNumber, gen, 'stopped')
      })
    },

    playOn(commandId: string, roundNumber: number, atServerTime: number, fromClipMs: number): Promise<void> {
      return enqueue('play_on', commandId, roundNumber, async (gen) => {
        const target = prepared
        if (!target || target.roundNumber !== roundNumber) return // nothing of this round to continue
        const client = requireApi()
        const state = await playerState(client)
        if (disposed || gen !== generation) return
        if (state?.isPlaying && state.itemUri === target.uri) {
          report({ commandId, roundNumber, status: 'playing' })
          return
        }
        const wait = atServerTime - now()
        if (wait > 0) await sleep(wait)
        if (disposed || gen !== generation) return
        if (state && !state.isPlaying && state.itemUri === target.uri) {
          // Paused on our song (buzz / clip pause): just continue from there.
          await client.request('PUT', '/me/player/play', { query: { device_id: target.deviceId } })
        } else {
          await client.request('PUT', '/me/player/play', {
            query: { device_id: target.deviceId },
            body: { uris: [target.uri], position_ms: target.clipStartMs + Math.max(0, Math.round(fromClipMs)) },
          })
        }
        started = true
        report({ commandId, roundNumber, status: 'playing' })
      })
    },

    async dispose(): Promise<void> {
      if (disposed) return
      const target = prepared
      const wasStarted = started
      disposed = true
      generation++
      prepared = null
      started = false
      await queue.catch(() => undefined)
      if (api && target && wasStarted) {
        // Best effort: do not leave the room's speaker playing a round's track.
        await api
          .request('PUT', '/me/player/pause', { query: { device_id: target.deviceId } })
          .catch(() => undefined)
      }
    },
  }
}

export function errorCodeOf(err: unknown): SpotifyPlaybackErrorCode {
  if (err instanceof SpotifyAuthError) {
    if (err.code === 'rate_limited') return 'rate_limited'
    if (err.code === 'network_error') return 'network_error'
    return 'not_authorized'
  }
  if (!(err instanceof SpotifyApiError)) return 'provider_error'
  if (err.status === 0) return 'network_error'
  if (err.status === 401) return 'not_authorized'
  if (err.status === 429) return 'rate_limited'
  if (err.reason === 'PREMIUM_REQUIRED') return 'premium_required'
  if (err.reason === 'NO_ACTIVE_DEVICE' || err.status === 404) return 'no_device'
  if (err.status === 403) return 'forbidden'
  if (err.status === 400) return 'bad_request'
  if (err.status >= 500) return 'spotify_unavailable'
  return 'provider_error'
}

function describeFailure(operation: SpotifyCallFailure['operation'], err: unknown): SpotifyCallFailure {
  return {
    operation,
    errorCode: errorCodeOf(err),
    status: err instanceof SpotifyApiError ? err.status : null,
    reason: err instanceof SpotifyApiError ? err.reason : err instanceof SpotifyAuthError ? err.code : null,
    message: err instanceof Error ? err.message : String(err),
  }
}
