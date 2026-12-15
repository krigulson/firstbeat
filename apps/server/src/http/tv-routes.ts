import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AppError } from '../errors'
import type { RoomRegistry } from '../rooms/room-registry'
import type { SessionStore } from '../sessions/session-store'
import type { TvDevice, TvOpenResult, TvService } from '../tv/tv-service'
import { parseOrThrow, requireBearerSession } from './validation'

export interface TvRouteDeps {
  registry: RoomRegistry
  sessions: SessionStore
  /** Null when TV control is switched off (TV_CONTROL_ENABLED=false). */
  tv: TvService | null
  /** Origin other devices on the LAN reach this server at, or null if unknown. */
  shareOrigin: () => string | null
}

const openSchema = z.object({ deviceId: z.string().min(1).max(100) }).strict()
const addSchema = z.object({ host: z.string().trim().min(7).max(15) }).strict()

/** "Show on TV" (host only): list LG webOS TVs on the home network and open TV mode on one. */
export async function registerTvRoutes(app: FastifyInstance, deps: TvRouteDeps): Promise<void> {
  const requireHostRoom = (request: Parameters<typeof requireBearerSession>[0]) => {
    const session = requireBearerSession(request, deps.sessions)
    const room = deps.registry.get(session.roomId)
    if (!room) throw new AppError('UNAUTHORIZED')
    if (session.role !== 'player' || !room.isHost(session.participantId)) throw new AppError('NOT_HOST')
    return room
  }

  app.get<{ Querystring: { refresh?: string } }>('/api/tv/devices', async (request): Promise<{ enabled: boolean; devices: TvDevice[] }> => {
    requireHostRoom(request)
    if (!deps.tv) return { enabled: false, devices: [] }
    return { enabled: true, devices: await deps.tv.devices(request.query.refresh === '1') }
  })

  app.post('/api/tv/devices', async (request) => {
    requireHostRoom(request)
    if (!deps.tv) throw new AppError('PROVIDER_UNAVAILABLE')
    const { host } = parseOrThrow(addSchema, request.body)
    const device = deps.tv.addManual(host)
    if (!device) throw new AppError('INVALID_PAYLOAD', 'not a private LAN address')
    return { device }
  })

  app.post('/api/tv/open', async (request): Promise<TvOpenResult> => {
    const room = requireHostRoom(request)
    if (!deps.tv) throw new AppError('PROVIDER_UNAVAILABLE')
    const { deviceId } = parseOrThrow(openSchema, request.body)
    const origin = deps.shareOrigin()
    if (!origin) return { result: 'no_lan_address' }
    // Waits while the TV asks to allow the connection (first time only, up to a minute).
    return deps.tv.open(deviceId, `${origin}/tv/${encodeURIComponent(room.code)}`)
  })
}
