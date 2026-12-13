/**
 * Minimal Spotify Web API client. All HTTP goes through the injected `fetch`.
 *
 * - 401 → the token source is invalidated and the request retried once with a refreshed token.
 * - 429 → waits for Retry-After when it is short (≤ maxRetryAfterMs), otherwise fails fast with a
 *   SpotifyApiError carrying retryAfterMs. Never hammers the API: attempts are capped.
 * - 5xx → idempotent GETs are retried once after a short backoff; commands are not retried.
 */
import { SPOTIFY_API_BASE_URL } from './config'
import type { SpotifyAccessTokenSource } from './auth'
import { SpotifyApiError } from './errors'
import { defaultSleep, isRecord, parseRetryAfterMs } from './util'

export interface SpotifyApiClientOptions {
  tokens: SpotifyAccessTokenSource
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  /** Longest Retry-After the client waits for by itself (default 2 s). */
  maxRetryAfterMs?: number
  /** Total attempts per request including retries (default 3). */
  maxAttempts?: number
  baseUrl?: string
}

export interface SpotifyApiRequest {
  query?: Record<string, string | number | undefined>
  body?: unknown
}

export interface SpotifyApiClient {
  /** Resolves with the parsed JSON body (null for 202/204/empty) or throws SpotifyApiError. */
  request(method: 'GET' | 'PUT' | 'POST', path: string, req?: SpotifyApiRequest): Promise<unknown>
}

const SERVER_ERROR_BACKOFF_MS = 250

export function createSpotifyApiClient(options: SpotifyApiClientOptions): SpotifyApiClient {
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init))
  const sleep = options.sleep ?? defaultSleep
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 2_000
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3)
  const baseUrl = options.baseUrl ?? SPOTIFY_API_BASE_URL

  return {
    async request(method, path, req = {}) {
      const url = new URL(`${baseUrl}${path}`)
      for (const [k, v] of Object.entries(req.query ?? {}))
        if (v !== undefined) url.searchParams.set(k, String(v))

      let refreshedAfter401 = false
      for (let attempt = 1; ; attempt++) {
        const token = await options.tokens.getAccessToken()
        if (!token)
          throw new SpotifyApiError(401, 'NOT_AUTHORIZED', 'No Spotify account is connected.')
        const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
        if (req.body !== undefined) headers['Content-Type'] = 'application/json'

        let res: Response
        try {
          res = await doFetch(url.toString(), {
            method,
            headers,
            body: req.body === undefined ? undefined : JSON.stringify(req.body),
          })
        } catch {
          throw new SpotifyApiError(
            0,
            'NETWORK_ERROR',
            `Could not reach the Spotify Web API (${method} ${path}).`,
          )
        }

        if (res.ok) return readJson(res)

        const canRetry = attempt < maxAttempts
        if (res.status === 401 && !refreshedAfter401 && canRetry) {
          refreshedAfter401 = true
          await options.tokens.invalidate()
          continue
        }
        if (res.status === 429) {
          const retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'))
          if (canRetry && retryAfterMs != null && retryAfterMs <= maxRetryAfterMs) {
            await sleep(retryAfterMs)
            continue
          }
          throw new SpotifyApiError(
            429,
            'RATE_LIMITED',
            `Spotify rate limit (${method} ${path}).`,
            retryAfterMs,
          )
        }
        if (res.status >= 500 && method === 'GET' && canRetry && attempt === 1) {
          await sleep(SERVER_ERROR_BACKOFF_MS)
          continue
        }
        const body = await readJson(res).catch(() => null)
        const error = isRecord(body) && isRecord(body.error) ? body.error : null
        const reason = error && typeof error.reason === 'string' ? error.reason : null
        const message =
          error && typeof error.message === 'string' ? error.message : `HTTP ${res.status}`
        throw new SpotifyApiError(
          res.status,
          reason,
          `Spotify ${method} ${path} failed: ${message}`,
        )
      }
    },
  }
}

async function readJson(res: Response): Promise<unknown> {
  if (res.status === 202 || res.status === 204) return null
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}
