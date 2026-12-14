import { createHash, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { AppError } from '../errors'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { RoomRegistry } from '../rooms/room-registry'
import type { RoomRuntime } from '../rooms/room-runtime'
import type { Session, SessionStore } from '../sessions/session-store'
import { requireBearerSession } from './validation'

export interface SpotifyRouteDeps {
  registry: RoomRegistry
  sessions: SessionStore
  providers: ProviderRegistry
  /** Base URL of the web app to return to after the OAuth callback. */
  appBaseUrl: string
}

export interface SpotifyStatusResponse {
  configured: boolean
  gameplayEnabled: boolean
  connected: boolean
}

const callbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(512).optional(),
  error: z.string().max(256).optional(),
})

const ROOM_KEY_PREFIX = 'room:'

/**
 * OAuth `state` browser binding (login-CSRF protection): /authorize stores the state in an HttpOnly
 * cookie of the browser that started the flow, and the callback only completes when that browser
 * presents the same state. Otherwise a victim tricked into opening someone else's authorize URL
 * would connect THEIR Spotify account to the attacker's room.
 *
 * The cookie is scoped to the callback path. Note: SPOTIFY_REDIRECT_URI must use the same host
 * name as the web app (cookies are per host, not per port), e.g. both `localhost` or both
 * `127.0.0.1`.
 */
export const OAUTH_STATE_COOKIE = 'fb_spotify_oauth'
const CALLBACK_PATH = '/api/spotify/callback'
/** Matches the auth provider's state lifetime (AUTH_STATE_TTL_MS, 10 minutes). */
const OAUTH_STATE_COOKIE_MAX_AGE_SEC = 600

/**
 * Spotify OAuth routes. Gated: unless SPOTIFY_GAMEPLAY_ENABLED=true and credentials are
 * configured, every route answers 403 PROVIDER_UNAVAILABLE with the policy note.
 */
export async function registerSpotifyRoutes(app: FastifyInstance, deps: SpotifyRouteDeps): Promise<void> {
  const { registry, sessions, providers } = deps
  const spotify = providers.spotify

  const requireEnabled = () => {
    const auth = spotify.auth
    if (!spotify.gameplayEnabled || !auth) throw new AppError('PROVIDER_UNAVAILABLE', spotify.policyNote)
    return auth
  }

  const requireRoomSession = (session: Session): RoomRuntime => {
    const room = registry.get(session.roomId)
    if (!room) throw new AppError('UNAUTHORIZED')
    return room
  }

  const requireHost = (session: Session): RoomRuntime => {
    const room = requireRoomSession(session)
    if (session.role !== 'player' || !room.isHost(session.participantId)) throw new AppError('NOT_HOST')
    return room
  }

  app.post('/api/spotify/authorize', async (request, reply) => {
    const auth = requireEnabled()
    const room = requireHost(requireBearerSession(request, sessions))
    const { authorizeUrl, state } = await auth.startAuthorization(spotify.sessionKeyForRoom(room.roomId))
    reply.header('set-cookie', stateCookie(request, state, OAUTH_STATE_COOKIE_MAX_AGE_SEC))
    return { authorizeUrl }
  })

  app.get('/api/spotify/callback', async (request, reply) => {
    const auth = requireEnabled()
    const bound = readCookie(request.headers.cookie, OAUTH_STATE_COOKIE)
    // Single use either way: clear the binding cookie.
    reply.header('set-cookie', stateCookie(request, '', 0))
    const query = callbackQuerySchema.safeParse(request.query)
    if (!query.success || query.data.error || !query.data.code || !query.data.state) {
      return redirectToApp(reply, deps.appBaseUrl, null, 'error')
    }
    if (bound === null || !sameSecret(bound, query.data.state)) {
      request.log.warn('spotify callback rejected: OAuth state not bound to this browser')
      return redirectToApp(reply, deps.appBaseUrl, null, 'error')
    }
    let roomCode: string | null = null
    try {
      const { sessionKey } = await auth.completeAuthorization({ state: query.data.state, code: query.data.code })
      const roomId = sessionKey.startsWith(ROOM_KEY_PREFIX) ? sessionKey.slice(ROOM_KEY_PREFIX.length) : null
      const room = roomId ? registry.get(roomId) : null
      if (room) {
        roomCode = room.code
        await room.refreshProviderStatus()
      }
      return redirectToApp(reply, deps.appBaseUrl, roomCode, 'connected')
    } catch (err) {
      request.log.warn({ err }, 'spotify authorization failed')
      return redirectToApp(reply, deps.appBaseUrl, roomCode, 'error')
    }
  })

  app.get('/api/spotify/status', async (request): Promise<SpotifyStatusResponse> => {
    requireEnabled()
    const room = requireRoomSession(requireBearerSession(request, sessions))
    return {
      configured: spotify.configured,
      gameplayEnabled: spotify.gameplayEnabled,
      connected: await spotify.isRoomConnected(room.roomId),
    }
  })

  app.post('/api/spotify/disconnect', async (request) => {
    const auth = requireEnabled()
    const room = requireHost(requireBearerSession(request, sessions))
    await auth.disconnect(spotify.sessionKeyForRoom(room.roomId))
    await room.refreshProviderStatus()
    return { ok: true as const }
  })
}

function stateCookie(request: FastifyRequest, value: string, maxAgeSec: number): string {
  const parts = [
    `${OAUTH_STATE_COOKIE}=${encodeURIComponent(value)}`,
    `Path=${CALLBACK_PATH}`,
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    'SameSite=Lax',
  ]
  // `request.protocol` honours X-Forwarded-Proto only from trusted proxies (TRUST_PROXY).
  if (request.protocol === 'https') parts.push('Secure')
  return parts.join('; ')
}

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue
    try {
      const value = decodeURIComponent(part.slice(eq + 1).trim())
      return value.length > 0 ? value : null
    } catch {
      return null
    }
  }
  return null
}

/** Constant-time comparison (digests have equal length whatever the inputs). */
function sameSecret(a: string, b: string): boolean {
  const da = createHash('sha256').update(a, 'utf8').digest()
  const db = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(da, db)
}

function redirectToApp(reply: FastifyReply, base: string, roomCode: string | null, result: 'connected' | 'error') {
  const path = roomCode ? `/room/${encodeURIComponent(roomCode)}` : '/'
  return reply.redirect(`${base}${path}?spotify=${result}`, 302)
}
