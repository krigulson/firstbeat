/**
 * Spotify Connect playback (gated): the server remote-controls a Spotify device (phone, speaker,
 * desktop app) of the connected Premium account.
 *
 * Endpoints: GET /me/player/devices, PUT /me/player/play {uris, position_ms} ?device_id,
 * PUT /me/player/pause ?device_id, GET /me/player (state polling).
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
import { SpotifyApiError } from './errors'
import { spotifyTrackIdOf } from './mapping'
import { defaultSleep, isRecord } from './util'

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
  | 'provider_error'

export interface SpotifyPlaybackDeps {
  config: SpotifyConfig
  /** Token source of the account controlling the room's speaker (normally the host's), or null. */
  tokensForRoom: (roomId: string) => SpotifyAccessTokenSource | null
  fetch?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Preferred Spotify Connect device name (case-insensitive); otherwise the active device. */
  preferredDeviceName?: string
  /** How long to wait for GET /me/player to confirm a play/pause (default 4 s). */
  confirmTimeoutMs?: number
  /** Polling interval while confirming (default 500 ms). */
  pollIntervalMs?: number
}

interface Device {
  id: string
  name: string
  isActive: boolean
  isRestricted: boolean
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
}

type Confirmation =
  { kind: 'confirmed'; state: PlayerState | null } | { kind: 'superseded' } | { kind: 'timeout' }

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

  const report = (o: PlaybackObservation) => {
    if (!disposed) context.report(o)
  }

  /** Supersedes older commands immediately, then runs `op` after previously queued commands. */
  function enqueue(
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
        if (gen === generation)
          report({ commandId, roundNumber, status: 'error', errorCode: errorCodeOf(err) })
      }
    }
    queue = queue.then(run, run)
    return queue
  }

  async function listDevices(client: SpotifyApiClient): Promise<Device[]> {
    const body = await client.request('GET', '/me/player/devices')
    const list = isRecord(body) && Array.isArray(body.devices) ? body.devices : []
    return list.flatMap((d) =>
      isRecord(d) && typeof d.id === 'string' && d.id
        ? [
            {
              id: d.id,
              name: typeof d.name === 'string' ? d.name : '',
              isActive: d.is_active === true,
              isRestricted: d.is_restricted === true,
            },
          ]
        : [],
    )
  }

  function chooseDevice(devices: Device[]): Device | null {
    const usable = devices.filter((d) => !d.isRestricted)
    const preferred = deps.preferredDeviceName?.trim().toLowerCase()
    return (
      (preferred ? usable.find((d) => d.name.trim().toLowerCase() === preferred) : undefined) ??
      usable.find((d) => d.isActive) ??
      usable[0] ??
      null
    )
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
        const code = errorCodeOf(err)
        if (code === 'not_authorized' || code === 'premium_required' || code === 'no_device') {
          return { available: false, reason: code }
        }
        return { available: false, reason: 'error', detail: code }
      }
    },

    prepare(commandId: string, roundNumber: number, track: Track, clip: ClipWindow): Promise<void> {
      return enqueue(commandId, roundNumber, async (gen) => {
        const id = track.provider === 'spotify' ? spotifyTrackIdOf(track.id) : null
        if (!id) {
          report({ commandId, roundNumber, status: 'error', errorCode: 'unsupported_track' })
          return
        }
        const client = requireApi()
        const device = chooseDevice(await listDevices(client))
        if (gen !== generation) return
        if (!device) {
          report({ commandId, roundNumber, status: 'error', errorCode: 'no_device' })
          return
        }
        // Deliberately no muted pre-start: nothing plays until the synchronized `play`.
        prepared = {
          roundNumber,
          uri: `spotify:track:${id}`,
          clipStartMs: clip.startMs,
          deviceId: device.id,
        }
        started = false
        report({ commandId, roundNumber, status: 'ready' })
      })
    },

    play(
      commandId: string,
      roundNumber: number,
      atServerTime: number,
      fromClipMs: number,
    ): Promise<void> {
      return enqueue(commandId, roundNumber, async (gen) => {
        const target = prepared
        if (!target || target.roundNumber !== roundNumber) {
          report({ commandId, roundNumber, status: 'error', errorCode: 'not_prepared' })
          return
        }
        const client = requireApi()
        const wait = atServerTime - now()
        if (wait > 0) await sleep(wait)
        if (disposed || gen !== generation) return
        const positionMs = target.clipStartMs + Math.max(0, Math.round(fromClipMs))
        await client.request('PUT', '/me/player/play', {
          query: { device_id: target.deviceId },
          body: { uris: [target.uri], position_ms: positionMs },
        })
        started = true
        const result = await confirm(
          client,
          gen,
          (s) => s != null && s.isPlaying && s.itemUri === target.uri,
        )
        if (result.kind === 'superseded') return
        if (result.kind === 'timeout') {
          report({ commandId, roundNumber, status: 'error', errorCode: 'playback_not_confirmed' })
          return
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
      return enqueue(commandId, roundNumber, (gen) =>
        pauseCommand(commandId, roundNumber, gen, 'paused'),
      )
    },

    stop(commandId: string, roundNumber: number): Promise<void> {
      return enqueue(commandId, roundNumber, (gen) =>
        pauseCommand(commandId, roundNumber, gen, 'stopped'),
      )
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

function errorCodeOf(err: unknown): SpotifyPlaybackErrorCode {
  if (!(err instanceof SpotifyApiError)) return 'provider_error'
  if (err.status === 401) return 'not_authorized'
  if (err.status === 429) return 'rate_limited'
  if (err.reason === 'PREMIUM_REQUIRED') return 'premium_required'
  if (err.reason === 'NO_ACTIVE_DEVICE' || err.status === 404) return 'no_device'
  return 'provider_error'
}
