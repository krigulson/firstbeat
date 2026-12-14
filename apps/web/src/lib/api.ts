/**
 * REST client for room creation / joining / spectating and provider status.
 * Contract: packages/shared/src/protocol.ts (REST DTOs).
 */
import type {
  CreateRoomRequest,
  JoinRoomRequest,
  ProviderInfo,
  SessionResponse,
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

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${serverOrigin()}${path}`, {
      method,
      headers: body === undefined ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' },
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
}
