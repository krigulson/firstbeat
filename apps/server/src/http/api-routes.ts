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
import { KeyedRateLimiter } from '../security/ip-rate-limiter'
import type { SessionStore } from '../sessions/session-store'
import { parseOrThrow } from './validation'

export interface ApiRouteDeps {
  registry: RoomRegistry
  sessions: SessionStore
  providers: ProviderRegistry
  repository: RoomRepository
  /** Join/create/spectate attempts per IP per minute (shared bucket). */
  roomEntryPerMinute: number
}

const codeParamsSchema = z.object({ code: z.string().max(32) })
const spectateRequestSchema = z.object({ resumeToken: z.string().min(16).max(256).optional() }).strict()

export async function registerApiRoutes(app: FastifyInstance, deps: ApiRouteDeps): Promise<void> {
  const { registry, sessions, providers } = deps
  // One shared per-IP budget for create + join + spectate (room-code guessing protection).
  const roomEntryLimiter = new KeyedRateLimiter(deps.roomEntryPerMinute, 60_000)
  const roomEntryLimit = {
    preHandler: async (request: FastifyRequest) => {
      if (!roomEntryLimiter.take(request.ip)) throw new AppError('RATE_LIMITED')
    },
  }

  /** Unknown, malformed and closed codes are indistinguishable (anti-enumeration). */
  const findRoom = (rawCode: unknown): RoomRuntime => {
    const params = codeParamsSchema.safeParse({ code: rawCode })
    const code = params.success ? roomCodeSchema.safeParse(params.data.code) : null
    const room = code?.success ? registry.getByCode(code.data) : null
    if (!room) throw new AppError('ROOM_NOT_FOUND')
    return room
  }

  app.post('/api/rooms', roomEntryLimit, async (request, reply) => {
    const body = parseOrThrow(createRoomRequestSchema, request.body)
    let settings: RoomSettings = DEFAULT_ROOM_SETTINGS
    if (body.settings) {
      // A room cannot have a Spotify connection before it exists.
      if (body.settings.playbackMode === 'spotify' || body.settings.catalogSource === 'spotify') {
        throw new AppError('PROVIDER_UNAVAILABLE')
      }
      const merged = applySettingsPatch(DEFAULT_ROOM_SETTINGS, body.settings)
      if (!merged) throw new AppError('INVALID_SETTINGS')
      settings = merged
    }
    const { room, hostId } = registry.createRoom(body.profile, settings)
    await room.persistNow()
    const { token } = await sessions.issue(room.roomId, hostId, 'player')
    const response: SessionResponse = { roomId: room.roomId, code: room.code, role: 'player', participantId: hostId, token }
    return reply.code(201).send(response)
  })

  app.post<{ Params: { code: string } }>('/api/rooms/:code/join', roomEntryLimit, async (request) => {
    const body = parseOrThrow(joinRoomRequestSchema, request.body)
    const room = findRoom(request.params.code)
    if (body.resumeToken) {
      const existing = sessions.resolve(body.resumeToken)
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
    const room = findRoom(request.params.code)
    if (body.resumeToken) {
      const existing = sessions.resolve(body.resumeToken)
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
    if (sessions.countForRoom(room.roomId, 'spectator') >= MAX_SPECTATORS_PER_ROOM) throw new AppError('ROOM_FULL')
    const spectatorId = randomUUID()
    const { token } = await sessions.issue(room.roomId, spectatorId, 'spectator')
    const response: SessionResponse = { roomId: room.roomId, code: room.code, role: 'spectator', participantId: spectatorId, token }
    return response
  })

  app.get('/api/providers', async () => providers.providerInfo())

  app.get('/api/health', async () => ({
    status: 'ok' as const,
    uptimeSec: Math.round(process.uptime()),
    rooms: registry.size,
    persistence: deps.repository.kind,
  }))
}
