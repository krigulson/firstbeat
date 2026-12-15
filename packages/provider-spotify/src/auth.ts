/**
 * Spotify OAuth: Authorization Code with PKCE (no client secret).
 *
 * - The code verifier never leaves the server; the browser only sees the authorize URL.
 * - `state` is random, bound to the requesting FIRSTBEAT session, valid for 10 minutes and
 *   single-use (consumed on the first completion attempt, successful or not). Binding it to the
 *   initiating browser (HttpOnly state cookie, checked before `completeAuthorization`) is the HTTP
 *   layer's job: see apps/server/src/http/spotify-routes.ts.
 * - Access tokens last about an hour and are refreshed on demand; a rotated refresh token is stored.
 *   `invalid_grant` on refresh means the grant is gone (expired/revoked) → tokens are dropped and
 *   the session is "not connected". Rate limits and server errors keep the tokens.
 * - Nothing in this module logs; error messages never contain tokens, codes or verifiers.
 */
import type { AuthProvider, OAuthStartResult } from '@firstbeat/music-provider'
import { SPOTIFY_ACCOUNTS_BASE_URL, assertSpotifyEnabled } from './config'
import type { SpotifyConfig } from './config'
import { SpotifyAuthError } from './errors'
import { codeChallengeS256, generateCodeVerifier, generateState } from './pkce'
import type { SpotifyTokenSet, SpotifyTokenStore } from './token-store'
import { isRecord, parseRetryAfterMs } from './util'

export const AUTH_STATE_TTL_MS = 10 * 60_000
/** Cap on concurrently pending authorizations (memory bound against abuse). */
export const MAX_PENDING_AUTHORIZATIONS = 1_000
/** Refresh this long before the access token actually expires. */
export const ACCESS_TOKEN_REFRESH_SKEW_MS = 60_000
/** Spotify refresh tokens expire 180 days after the user's authorization (not extended by refresh). */
export const REFRESH_TOKEN_MAX_AGE_MS = 180 * 24 * 60 * 60_000

/** Supplies a bearer token for Web API calls on behalf of ONE connected session. */
export interface SpotifyAccessTokenSource {
  /** A valid access token, refreshing if needed; null when the session is not connected. */
  getAccessToken(): Promise<string | null>
  /** Marks the current access token as unusable (e.g. after a 401) so the next call refreshes. */
  invalidate(): Promise<void>
}

export interface SpotifyAuthProvider extends AuthProvider {
  /** The scopes the user actually granted (an older connection may lack newer ones). */
  grantedScopes(sessionKey: string): Promise<string[]>
  getAccessToken(sessionKey: string): Promise<string | null>
  invalidateAccessToken(sessionKey: string): Promise<void>
  tokenSource(sessionKey: string): SpotifyAccessTokenSource
}

export interface SpotifyAuthDeps {
  tokenStore: SpotifyTokenStore
  fetch?: typeof fetch
  now?: () => number
}

interface PendingAuthorization {
  sessionKey: string
  codeVerifier: string
  expiresAt: number
}

/**
 * Creates the auth provider. Throws SpotifyGameplayDisabledError / SpotifyNotConfiguredError unless
 * gameplay is explicitly enabled and the app is configured.
 */
export function createSpotifyAuthProvider(
  config: SpotifyConfig,
  deps: SpotifyAuthDeps,
): SpotifyAuthProvider {
  assertSpotifyEnabled(config)
  const { clientId, redirectUri, scopes } = config
  const store = deps.tokenStore
  const doFetch: typeof fetch = deps.fetch ?? ((input, init) => fetch(input, init))
  const now = deps.now ?? Date.now
  const pending = new Map<string, PendingAuthorization>()
  const refreshing = new Map<string, Promise<string | null>>()

  function prunePending(): void {
    const t = now()
    for (const [state, p] of pending) if (p.expiresAt <= t) pending.delete(state)
  }

  async function postToken(
    params: Record<string, string>,
  ): Promise<{ status: number; body: unknown; retryAfterMs: number | null }> {
    let res: Response
    try {
      res = await doFetch(`${SPOTIFY_ACCOUNTS_BASE_URL}/api/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params).toString(),
      })
    } catch {
      throw new SpotifyAuthError('network_error', 'Could not reach the Spotify accounts service.')
    }
    const body: unknown = await res.json().catch(() => null)
    return {
      status: res.status,
      body,
      retryAfterMs: parseRetryAfterMs(res.headers.get('Retry-After')),
    }
  }

  function parseTokenResponse(
    body: unknown,
    previous: SpotifyTokenSet | null,
    issuedAt: number,
  ): SpotifyTokenSet | null {
    if (!isRecord(body)) return null
    const { access_token, refresh_token, expires_in, scope, token_type } = body
    if (typeof access_token !== 'string' || !access_token) return null
    if (typeof token_type === 'string' && token_type.toLowerCase() !== 'bearer') return null
    if (typeof expires_in !== 'number' || !Number.isFinite(expires_in) || expires_in <= 0)
      return null
    const refreshToken =
      typeof refresh_token === 'string' && refresh_token ? refresh_token : previous?.refreshToken
    if (!refreshToken) return null
    return {
      accessToken: access_token,
      refreshToken,
      expiresAt: issuedAt + expires_in * 1_000,
      scope: typeof scope === 'string' ? scope : (previous?.scope ?? ''),
      authorizedAt: previous?.authorizedAt ?? issuedAt,
    }
  }

  function errorCodeOf(body: unknown): string | null {
    return isRecord(body) && typeof body.error === 'string' ? body.error : null
  }

  function refreshExpired(tokens: SpotifyTokenSet): boolean {
    return now() - tokens.authorizedAt >= REFRESH_TOKEN_MAX_AGE_MS
  }

  async function refresh(sessionKey: string, tokens: SpotifyTokenSet): Promise<string | null> {
    if (refreshExpired(tokens)) {
      await store.delete(sessionKey)
      return null
    }
    const issuedAt = now()
    const res = await postToken({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: clientId,
    })
    if (res.status >= 200 && res.status < 300) {
      const next = parseTokenResponse(res.body, tokens, issuedAt)
      if (!next)
        throw new SpotifyAuthError(
          'refresh_failed',
          'Spotify returned an unexpected token response.',
        )
      await store.set(sessionKey, next)
      return next.accessToken
    }
    if (res.status === 400 && errorCodeOf(res.body) === 'invalid_grant') {
      // Refresh token expired or access revoked: the user must authorize again.
      await store.delete(sessionKey)
      return null
    }
    if (res.status === 429) {
      throw new SpotifyAuthError(
        'rate_limited',
        'Spotify rate-limited the token refresh.',
        res.retryAfterMs,
      )
    }
    throw new SpotifyAuthError(
      'refresh_failed',
      `Spotify token refresh failed with HTTP ${res.status}.`,
    )
  }

  async function getAccessToken(sessionKey: string): Promise<string | null> {
    const tokens = await store.get(sessionKey)
    if (!tokens) return null
    if (now() < tokens.expiresAt - ACCESS_TOKEN_REFRESH_SKEW_MS) return tokens.accessToken
    // One refresh per session at a time: refresh tokens may rotate, so concurrent refreshes with the
    // same old token could invalidate each other.
    const inFlight = refreshing.get(sessionKey)
    if (inFlight) return inFlight
    const p = refresh(sessionKey, tokens).finally(() => refreshing.delete(sessionKey))
    refreshing.set(sessionKey, p)
    return p
  }

  async function invalidateAccessToken(sessionKey: string): Promise<void> {
    const tokens = await store.get(sessionKey)
    if (tokens) await store.set(sessionKey, { ...tokens, expiresAt: 0 })
  }

  return {
    provider: 'spotify',

    isConfigured: () => true,

    async startAuthorization(sessionKey: string): Promise<OAuthStartResult> {
      if (!sessionKey) throw new SpotifyAuthError('invalid_session', 'A session key is required.')
      prunePending()
      for (const [state, p] of pending) if (p.sessionKey === sessionKey) pending.delete(state)
      while (pending.size >= MAX_PENDING_AUTHORIZATIONS) {
        const oldest = pending.keys().next().value
        if (oldest === undefined) break
        pending.delete(oldest)
      }
      const codeVerifier = generateCodeVerifier()
      const state = generateState()
      pending.set(state, { sessionKey, codeVerifier, expiresAt: now() + AUTH_STATE_TTL_MS })
      const url = new URL(`${SPOTIFY_ACCOUNTS_BASE_URL}/authorize`)
      url.search = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        state,
        scope: scopes.join(' '),
        code_challenge_method: 'S256',
        code_challenge: codeChallengeS256(codeVerifier),
      }).toString()
      return { authorizeUrl: url.toString(), state }
    },

    async completeAuthorization({ state, code }): Promise<{ sessionKey: string }> {
      const entry = pending.get(state)
      pending.delete(state) // single use, whatever happens next
      if (!entry)
        throw new SpotifyAuthError('invalid_state', 'Unknown or already used OAuth state.')
      if (now() >= entry.expiresAt)
        throw new SpotifyAuthError('state_expired', 'The OAuth state has expired.')
      if (!code) throw new SpotifyAuthError('token_exchange_failed', 'Missing authorization code.')
      const issuedAt = now()
      const res = await postToken({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: entry.codeVerifier,
      })
      if (res.status === 429) {
        throw new SpotifyAuthError(
          'rate_limited',
          'Spotify rate-limited the token exchange.',
          res.retryAfterMs,
        )
      }
      if (res.status < 200 || res.status >= 300) {
        const error = errorCodeOf(res.body)
        throw new SpotifyAuthError(
          'token_exchange_failed',
          `Spotify token exchange failed with HTTP ${res.status}${error ? ` (${error})` : ''}.`,
        )
      }
      const tokens = parseTokenResponse(res.body, null, issuedAt)
      if (!tokens)
        throw new SpotifyAuthError(
          'token_exchange_failed',
          'Spotify returned an unexpected token response.',
        )
      await store.set(entry.sessionKey, tokens)
      return { sessionKey: entry.sessionKey }
    },

    async isConnected(sessionKey: string): Promise<boolean> {
      const tokens = await store.get(sessionKey)
      if (!tokens) return false
      if (now() < tokens.expiresAt) return true
      if (refreshExpired(tokens)) {
        await store.delete(sessionKey)
        return false
      }
      return true
    },

    async disconnect(sessionKey: string): Promise<void> {
      // Spotify offers no token revocation endpoint; users can remove the app's access in their
      // Spotify account settings. We forget everything we hold for this session.
      for (const [state, p] of pending) if (p.sessionKey === sessionKey) pending.delete(state)
      await store.delete(sessionKey)
    },

    getAccessToken,
    invalidateAccessToken,

    async grantedScopes(sessionKey: string): Promise<string[]> {
      const tokens = await store.get(sessionKey)
      return tokens ? tokens.scope.split(/\s+/).filter(Boolean) : []
    },

    tokenSource(sessionKey: string): SpotifyAccessTokenSource {
      return {
        getAccessToken: () => getAccessToken(sessionKey),
        invalidate: () => invalidateAccessToken(sessionKey),
      }
    },
  }
}
