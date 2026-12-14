import { ERROR_CODES, MIN_PLAYERS_TO_START, type ErrorCode } from '@firstbeat/shared'
import { t, te } from './index'

/** Client-side failure codes in addition to the server's ErrorCode set. */
export type ClientErrorCode = ErrorCode | 'NOT_CONNECTED' | 'TIMEOUT' | 'NETWORK' | 'UNKNOWN'

const CLIENT_ONLY = ['NOT_CONNECTED', 'TIMEOUT', 'NETWORK', 'UNKNOWN'] as const

export function isClientErrorCode(value: unknown): value is ClientErrorCode {
  return (
    typeof value === 'string' &&
    ((ERROR_CODES as readonly string[]).includes(value) || (CLIENT_ONLY as readonly string[]).includes(value))
  )
}

/** Localized, user-facing message for an error code (never shows server developer detail). */
export function errorMessage(code: ClientErrorCode): string {
  return t(`errors.${code}`, { n: MIN_PLAYERS_TO_START })
}

/** A typed error carrying a stable code and its localized message. */
export class AppError extends Error {
  readonly code: ClientErrorCode
  constructor(code: ClientErrorCode, detail?: string) {
    super(detail ?? code)
    this.name = 'AppError'
    this.code = code
  }
  get userMessage(): string {
    return errorMessage(this.code)
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err
  if (err instanceof TypeError) return new AppError('NETWORK', err.message)
  return new AppError('UNKNOWN', err instanceof Error ? err.message : undefined)
}

/**
 * Provider unavailability → localized text. The server sends a stable reason code
 * (e.g. 'policy_restricted') or a dotted i18n-style key ending in one.
 */
export function providerReasonMessage(reason: string | null | undefined): string {
  if (!reason) return t('providerReasons.unknown')
  const code = reason.split('.').pop() ?? reason
  const key = `providerReasons.${code}`
  return te(key) ? t(key) : t('providerReasons.unknown')
}
