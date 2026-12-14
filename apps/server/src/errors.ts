import type { ApiError, ErrorCode } from '@firstbeat/shared'
import { ERROR_CODES } from '@firstbeat/shared'

/**
 * Error carrying a protocol ErrorCode. Thrown inside HTTP routes and socket handlers and mapped
 * to `{ error: { code } }` / `Ack { ok: false }`. Never carries stack traces to clients.
 */
export class AppError extends Error {
  readonly code: ErrorCode
  /** Optional developer-facing detail that is safe to send to clients. */
  readonly publicMessage: string | undefined

  constructor(code: ErrorCode, publicMessage?: string) {
    super(publicMessage ? `${code}: ${publicMessage}` : code)
    this.name = 'AppError'
    this.code = code
    this.publicMessage = publicMessage
  }
}

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  ROOM_NOT_FOUND: 404,
  ROOM_FULL: 409,
  ROOM_CLOSED: 410,
  NOT_HOST: 403,
  NOT_DJ: 403,
  NOT_PLAYBACK_CONTROLLER: 403,
  INVALID_PHASE: 409,
  INVALID_PAYLOAD: 400,
  INVALID_SETTINGS: 400,
  NOT_ELIGIBLE: 403,
  DUPLICATE: 409,
  STALE: 409,
  RATE_LIMITED: 429,
  BUZZER_CLOSED: 409,
  BUZZER_LOCKED: 409,
  ALREADY_SUBMITTED: 409,
  TRACK_NOT_AVAILABLE: 404,
  TRACK_ALREADY_PLAYED: 409,
  PROVIDER_UNAVAILABLE: 403,
  PROVIDER_NOT_AUTHORIZED: 403,
  NOT_ENOUGH_PLAYERS: 409,
  GAME_IN_PROGRESS: 409,
  PLAYER_NOT_FOUND: 404,
  INTERNAL: 500,
}

export function httpStatusFor(code: ErrorCode): number {
  return HTTP_STATUS[code]
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value)
}

/**
 * Converts anything thrown into a client-safe ApiError (unknown errors become INTERNAL). INTERNAL
 * never carries a message to clients, whatever its origin: log it server-side instead.
 */
export function toApiError(err: unknown): ApiError {
  if (err instanceof AppError && err.code !== 'INTERNAL') {
    return err.publicMessage ? { code: err.code, message: err.publicMessage } : { code: err.code }
  }
  return { code: 'INTERNAL' }
}
