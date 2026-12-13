/** Test doubles: an in-memory fake `fetch`, a manual clock and token sources. No network. */
import type { SpotifyAccessTokenSource } from '../src'
import { loadSpotifyConfig } from '../src'
import type { SpotifyConfig } from '../src'

export interface RecordedRequest {
  method: string
  url: URL
  headers: Headers
  body: string | null
}

type Handler = (req: RecordedRequest) => Response | Promise<Response>

export class FakeFetch {
  readonly calls: RecordedRequest[] = []
  readonly #routes = new Map<string, { handlers: Handler[]; used: number }>()

  /** (Re)defines a route. Its handlers are used in order; the last one repeats. */
  on(method: string, url: string, ...handlers: Handler[]): this {
    this.#routes.set(`${method} ${url}`, { handlers, used: 0 })
    return this
  }

  calledWith(method: string, url: string): RecordedRequest[] {
    return this.calls.filter(
      (c) => c.method === method && `${c.url.origin}${c.url.pathname}` === url,
    )
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    )
    const method = (init?.method ?? 'GET').toUpperCase()
    const req: RecordedRequest = {
      method,
      url,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    }
    this.calls.push(req)
    const key = `${method} ${url.origin}${url.pathname}`
    const route = this.#routes.get(key)
    if (!route || route.handlers.length === 0) throw new Error(`FakeFetch: no route for ${key}`)
    const handler = route.handlers[Math.min(route.used, route.handlers.length - 1)]!
    route.used++
    return handler(req)
  }
}

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

export function noContent(): Response {
  return new Response(null, { status: 204 })
}

export class ManualClock {
  constructor(public time = 1_700_000_000_000) {}
  readonly now = (): number => this.time
  readonly sleeps: number[] = []
  readonly sleep = async (ms: number): Promise<void> => {
    this.sleeps.push(ms)
    this.time += ms
  }
}

export function staticTokens(
  ...tokens: Array<string | null>
): SpotifyAccessTokenSource & { invalidations: number } {
  let index = 0
  const source = {
    invalidations: 0,
    getAccessToken: async () => tokens[Math.min(index, tokens.length - 1)] ?? null,
    invalidate: async () => {
      source.invalidations++
      index++
    },
  }
  return source
}

export const CLIENT_ID = '0123456789abcdef0123456789abcdef'
export const REDIRECT_URI = 'https://firstbeat.example/api/spotify/callback'

export function enabledConfig(): SpotifyConfig {
  return loadSpotifyConfig({
    SPOTIFY_CLIENT_ID: CLIENT_ID,
    SPOTIFY_REDIRECT_URI: REDIRECT_URI,
    SPOTIFY_GAMEPLAY_ENABLED: 'true',
  })
}

export function spotifyTrackJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '4u7EnebtmKWzUH433cf5Qv',
    name: 'Bohemian Rhapsody - Remastered 2011',
    artists: [{ name: 'Queen' }],
    duration_ms: 354_320,
    is_local: false,
    album: {
      name: 'A Night At The Opera (2011 Remaster)',
      release_date: '1975-11-21',
      release_date_precision: 'day',
      images: [
        { url: 'https://i.scdn.co/image/small', width: 64, height: 64 },
        { url: 'https://i.scdn.co/image/large', width: 640, height: 640 },
      ],
    },
    external_urls: { spotify: 'https://open.spotify.com/track/4u7EnebtmKWzUH433cf5Qv' },
    ...overrides,
  }
}
