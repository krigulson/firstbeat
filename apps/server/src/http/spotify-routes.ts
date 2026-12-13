import type { FastifyInstance, FastifyReply } from 'fastify'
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

  app.post('/api/spotify/authorize', async (request) => {
    const auth = requireEnabled()
    const room = requireHost(requireBearerSession(request, sessions))
    const { authorizeUrl } = await auth.startAuthorization(spotify.sessionKeyForRoom(room.roomId))
    return { authorizeUrl }
  })

  app.get('/api/spotify/callback', async (request, reply) => {
    const auth = requireEnabled()
    const query = callbackQuerySchema.safeParse(request.query)
    if (!query.success || query.data.error || !query.data.code || !query.data.state) {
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

function redirectToApp(reply: FastifyReply, base: string, roomCode: string | null, result: 'connected' | 'error') {
  const path = roomCode ? `/room/${encodeURIComponent(roomCode)}` : '/'
  return reply.redirect(`${base}${path}?spotify=${result}`, 302)
}
