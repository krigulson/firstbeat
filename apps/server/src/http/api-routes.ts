import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { RoomSettings, SessionResponse } from '@firstbeat/shared'
import {
  DEFAULT_ROOM_SETTINGS,
  MAX_SPECTATORS_PER_ROOM,
  applySettingsPatch,
  createRoomRequestSchema,
  joinRoomRequestSchema,
  roomCodeSchema,
} from '@firstbeat/shared'
import { AppError } from '../errors'
import type { RoomRepository } from '../persistence/repository'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { RoomRegistry } from '../rooms/room-registry'
import type { RoomRuntime } from '../rooms/room-runtime'
import type { Clock } from '../clock'
import { clientKey } from '../security/client-ip'
import { KeyedRateLimiter } from '../security/ip-rate-limiter'
import { FailedLookupThrottle } from '../security/lookup-throttle'
import { hashToken } from '../security/tokens'
import type { Session, SessionStore } from '../sessions/session-store'
import { parseOrThrow } from './validation'

export interface ApiRouteDeps {
  registry: RoomRegistry
  sessions: SessionStore
  providers: ProviderRegistry
  repository: RoomRepository
  clock: Clock
  /** Join/create/spectate attempts per IP per minute (shared bucket). */
  roomEntryPerMinute: number
  /** Server-wide failed room-code lookups per minute before lookups pause for everyone. */
  failedLookupsPerMinute: number
}

const codeParamsSchema = z.object({ code: z.string().max(32) })
const spectateRequestSchema = z.object({ resumeToken: z.string().min(16).max(256).optional() }).strict()

export async function registerApiRoutes(app: FastifyInstance, deps: ApiRouteDeps): Promise<void> {
  const { registry, sessions, providers } = deps
  // One shared per-IP budget for create + join + spectate (room-code guessing protection).
  // IPv6 clients share one bucket per /64 (see clientKey).
  const roomEntryLimiter = new KeyedRateLimiter(deps.roomEntryPerMinute, 60_000)
  const roomEntryLimit = {
    preHandler: async (request: FastifyRequest) => {
      if (!roomEntryLimiter.take(clientKey(request.ip))) throw new AppError('RATE_LIMITED')
    },
  }
  const lookupThrottle = new FailedLookupThrottle(deps.failedLookupsPerMinute, () => deps.clock.now())

  /**
   * Resolves a room code. Unknown, malformed and closed codes are indistinguishable
   * (anti-enumeration), and while the server-wide failed-lookup throttle is engaged every lookup is
   * refused — unless the caller proves membership with a live session token of that room.
   */
  const findRoom = (rawCode: unknown, member: Session | null): RoomRuntime => {
    const params = codeParamsSchema.safeParse({ code: rawCode })
    const code = params.success ? roomCodeSchema.safeParse(params.data.code) : null
    if (member) {
      const room = registry.get(member.roomId)
      if (room && code?.success && room.code === code.data) return room
    }
    if (lookupThrottle.isLocked()) throw new AppError('RATE_LIMITED')
    const room = code?.success ? registry.getByCode(code.data) : null
    if (!room) {
      lookupThrottle.recordFailure()
      throw new AppError('ROOM_NOT_FOUND')
    }
    return room
  }

  /** A resume token of a participant kicked from this room cannot be used to come back. */
  const rejectBanned = (room: RoomRuntime, resumeToken: string | undefined): void => {
    if (resumeToken && room.isTokenBanned(hashToken(resumeToken))) throw new AppError('UNAUTHORIZED')
  }

  app.post('/api/rooms', roomEntryLimit, async (request, reply) => {
    const body = parseOrThrow(createRoomRequestSchema, request.body)
    let settings: RoomSettings = DEFAULT_ROOM_SETTINGS
    if (body.settings) {
      // Spotify rooms need the server's Spotify account to be connected (possible before any room).
      if (body.settings.playbackMode === 'spotify' || body.settings.catalogSource === 'spotify') {
        const spotify = providers.spotify
        if (!spotify.gameplayEnabled || !(await spotify.isAccountConnected())) throw new AppError('PROVIDER_UNAVAILABLE')
      }
      const merged = applySettingsPatch(DEFAULT_ROOM_SETTINGS, body.settings)
      if (!merged) throw new AppError('INVALID_SETTINGS')
      settings = merged
    }
    const { room, hostId } = registry.createRoom(body.profile, settings, clientKey(request.ip))
    if (settings.playbackMode === 'spotify') {
      if (body.playlists?.length) room.setPlaylists(hostId, body.playlists)
      await room.refreshProviderStatus()
    }
    await room.persistNow()
    const { token } = await sessions.issue(room.roomId, hostId, 'player')
    const response: SessionResponse = { roomId: room.roomId, code: room.code, role: 'player', participantId: hostId, token }
    return reply.code(201).send(response)
  })

  app.post<{ Params: { code: string } }>('/api/rooms/:code/join', roomEntryLimit, async (request) => {
    const body = parseOrThrow(joinRoomRequestSchema, request.body)
    const existing = body.resumeToken ? sessions.resolve(body.resumeToken) : null
    const room = findRoom(request.params.code, existing?.role === 'player' ? existing : null)
    rejectBanned(room, body.resumeToken)
    if (body.resumeToken) {
      if (existing && existing.roomId === room.roomId && existing.role === 'player' && room.hasPlayer(existing.participantId)) {
        const resumed: SessionResponse = {
          roomId: room.roomId,
          code: room.code,
          role: 'player',
          participantId: existing.participantId,
          token: body.resumeToken,
        }
        return resumed
      }
    }
    const playerId = room.joinPlayer(body.profile)
    const { token } = await sessions.issue(room.roomId, playerId, 'player')
    const response: SessionResponse = { roomId: room.roomId, code: room.code, role: 'player', participantId: playerId, token }
    return response
  })

  app.post<{ Params: { code: string } }>('/api/rooms/:code/spectate', roomEntryLimit, async (request) => {
    const body = parseOrThrow(spectateRequestSchema, request.body ?? {})
    const existing = body.resumeToken ? sessions.resolve(body.resumeToken) : null
    const room = findRoom(request.params.code, existing?.role === 'spectator' ? existing : null)
    rejectBanned(room, body.resumeToken)
    if (body.resumeToken) {
      if (existing && existing.roomId === room.roomId && existing.role === 'spectator') {
        const resumed: SessionResponse = {
          roomId: room.roomId,
          code: room.code,
          role: 'spectator',
          participantId: existing.participantId,
          token: body.resumeToken,
        }
        return resumed
      }
    }
    // Only connected devices and sessions issued in the last minutes hold a slot.
    if (room.spectatorSlotsInUse() >= MAX_SPECTATORS_PER_ROOM) throw new AppError('ROOM_FULL')
    const spectatorId = randomUUID()
    const { token } = await sessions.issue(room.roomId, spectatorId, 'spectator')
    const response: SessionResponse = { roomId: room.roomId, code: room.code, role: 'spectator', participantId: spectatorId, token }
    return response
  })

  app.get('/api/providers', async () => providers.providerInfo())

  // No room count: it would tell code guessers how dense the code space is.
  app.get('/api/health', async () => ({
    status: 'ok' as const,
    uptimeSec: Math.round(process.uptime()),
    persistence: deps.repository.kind,
  }))
}
