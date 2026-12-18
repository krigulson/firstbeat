/**
 * REST client for room creation / joining / spectating and provider status.
 * Contract: packages/shared/src/protocol.ts (REST DTOs).
 */
import type {
  CreateRoomRequest,
  GamePlaylistResponse,
  JoinRoomRequest,
  ProviderInfo,
  ServerInfoResponse,
  SessionResponse,
  RoomPlaylist,
  SpotifyDevicesResponse,
  SpotifyPlaylistsResponse,
  SpotifyLinkResponse,
  SpotifyStatusResponse,
  TvDeviceInfo,
  TvDevicesResponse,
  TvOpenResponse,
} from '@firstbeat/shared'
import { AppError, isClientErrorCode } from '@/i18n/errors'

export function serverOrigin(): string {
  return import.meta.env.VITE_SERVER_URL ?? ''
}

const REQUEST_TIMEOUT_MS = 10_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Extracts an error code from the server's error body (`{ error: { code } }` or `{ code }`). */
function errorFromBody(body: unknown, status: number): AppError {
  const candidate = isRecord(body) ? (isRecord(body.error) ? body.error.code : body.code) : undefined
  if (isClientErrorCode(candidate)) return new AppError(candidate)
  if (status === 404) return new AppError('ROOM_NOT_FOUND')
  if (status === 429) return new AppError('RATE_LIMITED')
  if (status === 401 || status === 403) return new AppError('UNAUTHORIZED')
  if (status >= 500) return new AppError('INTERNAL')
  return new AppError('UNKNOWN', `HTTP ${status}`)
}

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  token?: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let res: Response
  try {
    res = await fetch(`${serverOrigin()}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      credentials: 'same-origin',
    })
  } catch (err) {
    throw controller.signal.aborted ? new AppError('TIMEOUT') : new AppError('NETWORK', err instanceof Error ? err.message : undefined)
  } finally {
    clearTimeout(timer)
  }
  let parsed: unknown = null
  const text = await res.text()
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
  }
  if (!res.ok) throw errorFromBody(parsed, res.status)
  // Accept both a bare DTO and an Ack-style `{ ok: true, data }` envelope.
  if (isRecord(parsed) && parsed.ok === true && 'data' in parsed) return parsed.data as T
  if (isRecord(parsed) && parsed.ok === false) throw errorFromBody(parsed, res.status)
  return parsed as T
}

export const api = {
  createRoom(req: CreateRoomRequest): Promise<SessionResponse> {
    return request<SessionResponse>('POST', '/api/rooms', req)
  },
  joinRoom(code: string, req: JoinRoomRequest): Promise<SessionResponse> {
    return request<SessionResponse>('POST', `/api/rooms/${encodeURIComponent(code)}/join`, req)
  },
  spectate(code: string, resumeToken?: string): Promise<SessionResponse> {
    return request<SessionResponse>(
      'POST',
      `/api/rooms/${encodeURIComponent(code)}/spectate`,
      resumeToken ? { resumeToken } : {},
    )
  },
  providers(): Promise<ProviderInfo> {
    return request<ProviderInfo>('GET', '/api/providers')
  },
  serverInfo(): Promise<ServerInfoResponse> {
    return request<ServerInfoResponse>('GET', '/api/server-info')
  },
  tvDevices(token: string, refresh = false): Promise<TvDevicesResponse> {
    // Searching the network takes a few seconds.
    return request<TvDevicesResponse>('GET', `/api/tv/devices${refresh ? '?refresh=1' : ''}`, undefined, token, 15_000)
  },
  tvAdd(token: string, host: string): Promise<{ device: TvDeviceInfo }> {
    return request<{ device: TvDeviceInfo }>('POST', '/api/tv/devices', { host }, token)
  },
  tvOpen(token: string, deviceId: string): Promise<TvOpenResponse> {
    // The first time, the TV asks to allow the connection: give the user a minute.
    return request<TvOpenResponse>('POST', '/api/tv/open', { deviceId }, token, 75_000)
  },
  /** Without a token (create screen): the server's Spotify account, no room. */
  spotifyStatus(token?: string): Promise<SpotifyStatusResponse> {
    return request<SpotifyStatusResponse>('GET', '/api/spotify/status', undefined, token)
  },
  spotifyLink(token?: string): Promise<SpotifyLinkResponse> {
    return request<SpotifyLinkResponse>('POST', '/api/spotify/link', {}, token)
  },
  spotifyDevices(token: string): Promise<SpotifyDevicesResponse> {
    return request<SpotifyDevicesResponse>('GET', '/api/spotify/devices', undefined, token)
  },
  spotifySelectDevice(token: string, deviceId: string | null): Promise<{ ok: true }> {
    return request<{ ok: true }>('POST', '/api/spotify/device', { deviceId }, token)
  },
  /** The account's own playlists (host session, or on the server computer without one). */
  spotifyPlaylists(token?: string): Promise<SpotifyPlaylistsResponse> {
    return request<SpotifyPlaylistsResponse>('GET', '/api/spotify/playlists', undefined, token, 20_000)
  },
  /** Host, after the game: the game's songs as a new private Spotify playlist (D-024). */
  saveGamePlaylist(token: string): Promise<GamePlaylistResponse> {
    return request<GamePlaylistResponse>('POST', '/api/spotify/game-playlist', undefined, token, 60_000)
  },
  roomPlaylists(token: string): Promise<{ playlists: RoomPlaylist[] }> {
    return request<{ playlists: RoomPlaylist[] }>('GET', '/api/spotify/room-playlists', undefined, token)
  },
  setRoomPlaylists(token: string, playlists: RoomPlaylist[]): Promise<{ ok: true }> {
    return request<{ ok: true }>('POST', '/api/spotify/room-playlists', { playlists }, token)
  },
  spotifyDisconnect(token?: string): Promise<{ ok: true }> {
    return request<{ ok: true }>('POST', '/api/spotify/disconnect', {}, token)
  },
}
