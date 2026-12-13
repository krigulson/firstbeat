/**
 * Error types. Messages are developer-facing and NEVER contain tokens, codes or verifiers.
 */

/** Thrown by every factory while SPOTIFY_GAMEPLAY_ENABLED is not 'true'. */
export class SpotifyGameplayDisabledError extends Error {
  readonly code = 'policy_restricted'
  constructor() {
    super('Spotify gameplay is disabled by policy (SPOTIFY_GAMEPLAY_ENABLED is not "true").')
    this.name = 'SpotifyGameplayDisabledError'
  }
}

/** Thrown by every factory when the client id / redirect URI are missing or invalid. */
export class SpotifyNotConfiguredError extends Error {
  readonly code = 'not_configured'
  constructor() {
    super('Spotify is not configured (SPOTIFY_CLIENT_ID / SPOTIFY_REDIRECT_URI).')
    this.name = 'SpotifyNotConfiguredError'
  }
}

export type SpotifyAuthErrorCode =
  | 'invalid_session'
  | 'invalid_state'
  | 'state_expired'
  | 'token_exchange_failed'
  | 'refresh_failed'
  | 'rate_limited'
  | 'network_error'

export class SpotifyAuthError extends Error {
  constructor(
    readonly code: SpotifyAuthErrorCode,
    message: string,
    /** Set for rate_limited. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(message)
    this.name = 'SpotifyAuthError'
  }
}

/** A failed Web API call. `status` 0 = network failure, 401 + NOT_AUTHORIZED = no usable token. */
export class SpotifyApiError extends Error {
  constructor(
    readonly status: number,
    /** Spotify's `error.reason` (e.g. PREMIUM_REQUIRED, NO_ACTIVE_DEVICE) or a local code. */
    readonly reason: string | null,
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message)
    this.name = 'SpotifyApiError'
  }
}
