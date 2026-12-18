import type { Logger } from 'pino'
import type { Server, Socket } from 'socket.io'
import type { z } from 'zod'
import type { Ack, ClientToServerEvents, ServerToClientEvents } from '@firstbeat/shared'
import {
  RATE_LIMITS,
  answerSubmitSchema,
  buzzSchema,
  clockPingSchema,
  djReviewSchema,
  djSearchSchema,
  djSelectTrackSchema,
  kickSchema,
  playbackReportSchema,
  playerProfileSchema,
  roomSettingsPatchSchema,
  liveSettingsPatchSchema,
  answerVoteSchema,
  answerDisputeSchema,
  reactionSchema,
  queueSearchSchema,
  queueAddSchema,
  queueRemoveSchema,
  setPlaybackControllerSchema,
  transferHostSchema,
} from '@firstbeat/shared'
import type { Clock } from '../clock'
import { AppError, toApiError } from '../errors'
import type { RoomRegistry } from '../rooms/room-registry'
import type { RoomRuntime } from '../rooms/room-runtime'
import type { ParticipantConnection } from '../rooms/types'
import { clientAddress, clientKey, type TrustProxyFn } from '../security/client-ip'
import { TokenBucket, monotonicMs } from '../security/token-bucket'
import type { Session, SessionStore } from '../sessions/session-store'

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface InterServerEvents {}

export interface SocketData {
  session: Session
  /** Per-client key (IP, IPv6 /64) the socket counts against. */
  clientKey: string
}

export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
export type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>

type EventName = keyof ClientToServerEvents
type LastParam<F> = F extends (...args: infer A) => void ? (A extends [...unknown[], infer L] ? L : never) : never
/** The `T` of `Ack<T>` for an event's ack callback. */
export type AckDataOf<E extends EventName> = LastParam<ClientToServerEvents[E]> extends (res: Ack<infer T>) => void ? T : never

interface HandlerContext {
  socket: GameSocket
  session: Session
  room: RoomRuntime
  /** Player or spectator id — always taken from the authenticated session. */
  participantId: string
}

interface HandlerSpec<E extends EventName, P> {
  /** Payload schema, or null for events whose only argument is the ack. */
  schema: z.ZodType<P> | null
  /** Who may send this event. */
  roles: 'player' | 'any'
  /** Extra per-event budget on top of the generic one. */
  limiter?: 'buzz' | 'search' | 'reaction'
  handle: (ctx: HandlerContext, payload: P) => AckDataOf<E> | Promise<AckDataOf<E>>
}

export interface GatewayOptions {
  registry: RoomRegistry
  sessions: SessionStore
  clock: Clock
  logger: Logger
  /** Same trust-proxy rules as HTTP, applied to the handshake's X-Forwarded-For. */
  trustProxy: TrustProxyFn
  /** Concurrent sockets per client key. */
  maxSocketsPerIp: number
}

interface SocketLimiters {
  generic: TokenBucket
  buzz: TokenBucket
  search: TokenBucket
  reaction: TokenBucket
}

/** Untyped view used only to register listeners that receive untrusted arguments. */
interface RawListenerTarget {
  on(event: string, listener: (...args: unknown[]) => void): unknown
}

/**
 * Socket.IO gateway: handshake authentication, connection replacement, per-socket rate limits,
 * payload validation, identity injection from the session, acks and error mapping.
 */
export function attachSocketGateway(io: GameServer, options: GatewayOptions): void {
  const { registry, sessions, clock, logger } = options
  /** Open sockets per client key (one home network should not be able to hog the server). */
  const socketsPerClient = new Map<string, number>()

  io.use((socket, next) => {
    const key = clientKey(
      clientAddress(socket.request.socket.remoteAddress, socket.request.headers['x-forwarded-for'], options.trustProxy),
    )
    if ((socketsPerClient.get(key) ?? 0) >= options.maxSocketsPerIp) return next(new Error('RATE_LIMITED'))
    socket.data.clientKey = key
    const auth: unknown = socket.handshake.auth
    const token = typeof auth === 'object' && auth !== null ? (auth as Record<string, unknown>)['token'] : undefined
    const session = sessions.resolve(token)
    const room = session ? registry.get(session.roomId) : null
    if (!session || !room) return next(new Error('UNAUTHORIZED'))
    if (session.role === 'player' && !room.hasPlayer(session.participantId)) return next(new Error('UNAUTHORIZED'))
    socket.data.session = session
    next()
  })

  io.on('connection', (socket) => {
    const session = socket.data.session
    const key = socket.data.clientKey
    socketsPerClient.set(key, (socketsPerClient.get(key) ?? 0) + 1)
    socket.on('disconnect', () => {
      const n = (socketsPerClient.get(key) ?? 1) - 1
      if (n <= 0) socketsPerClient.delete(key)
      else socketsPerClient.set(key, n)
    })
    const room = registry.get(session.roomId)
    if (!room) {
      socket.disconnect(true)
      return
    }
    const connection: ParticipantConnection = {
      connectionId: socket.id,
      participantId: session.participantId,
      role: session.role,
      emit: (event, ...args) => {
        socket.emit(event, ...args)
      },
      disconnect: () => {
        socket.disconnect(true)
      },
    }
    const now = monotonicMs()
    const limiters: SocketLimiters = {
      generic: new TokenBucket(RATE_LIMITS.socketEventsPerSecond, 1_000, now),
      buzz: new TokenBucket(RATE_LIMITS.buzzPerSecond, 1_000, now),
      search: new TokenBucket(RATE_LIMITS.searchPer10s, 10_000, now),
      reaction: new TokenBucket(RATE_LIMITS.reactionsPer2s, 2_000, now),
    }
    const log = logger.child({ roomId: session.roomId, participantId: session.participantId, role: session.role })

    const on = <E extends EventName, P>(event: E, spec: HandlerSpec<E, P>): void => {
      registerHandler(socket, event, spec, { registry, sessions, limiters, log })
    }

    // ── sync / clock ──
    on('room:sync', {
      schema: null,
      roles: 'any',
      handle: ({ room: r, participantId }) => r.syncPayload(participantId, session.role),
    })
    on('clock:ping', {
      schema: clockPingSchema,
      roles: 'any',
      handle: (_ctx, p) => ({ clientSentAt: p.clientSentAt, serverNow: clock.now() }),
    })

    // ── room / host controls ──
    on('room:updateSettings', {
      schema: roomSettingsPatchSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, patch) => r.updateSettings(participantId, patch),
    })
    on('room:updateLiveSettings', {
      schema: liveSettingsPatchSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, patch) => r.updateLiveSettings(participantId, patch),
    })
    on('room:updateProfile', {
      schema: playerProfileSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, profile) => r.updateProfile(participantId, profile),
    })
    on('room:kick', {
      schema: kickSchema,
      roles: 'player',
      // `playerId` may also name a spectator device (KICK_SPECTATOR).
      handle: ({ room: r, participantId }, p) => r.kick(participantId, p.playerId),
    })
    on('room:transferHost', {
      schema: transferHostSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) =>
        r.dispatchOrThrow({ type: 'TRANSFER_HOST', by: participantId, playerId: p.playerId }),
    })
    on('room:setPlaybackController', {
      schema: setPlaybackControllerSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) =>
        r.dispatchOrThrow({ type: 'SET_PLAYBACK_CONTROLLER', by: participantId, participantId: p.participantId }),
    })
    on('room:leave', {
      schema: null,
      roles: 'any',
      handle: ({ room: r, participantId }) => {
        if (session.role === 'spectator') {
          // Ack first, then close the connection.
          setImmediate(() => r.removeSpectator(participantId))
          return
        }
        r.dispatchOrThrow({ type: 'PLAYER_LEAVE', playerId: participantId })
      },
    })

    // ── game flow (host) ──
    const hostCommand = (type: 'START_GAME' | 'PAUSE' | 'RESUME' | 'SKIP_ROUND' | 'END_GAME' | 'PLAY_AGAIN' | 'RETURN_TO_LOBBY') =>
      ({
        schema: null,
        roles: 'player',
        handle: ({ room: r, participantId }: HandlerContext) => r.dispatchOrThrow({ type, by: participantId }),
      }) as const
    on('game:start', hostCommand('START_GAME'))
    on('game:pause', hostCommand('PAUSE'))
    on('game:resume', hostCommand('RESUME'))
    on('game:skipRound', hostCommand('SKIP_ROUND'))
    on('game:end', hostCommand('END_GAME'))
    on('game:playAgain', hostCommand('PLAY_AGAIN'))
    on('game:returnToLobby', hostCommand('RETURN_TO_LOBBY'))

    // ── DJ ──
    on('dj:refreshSuggestions', {
      schema: null,
      roles: 'player',
      limiter: 'search',
      handle: ({ room: r, participantId }) => r.djRefreshSuggestions(participantId),
    })
    on('dj:search', {
      schema: djSearchSchema,
      roles: 'player',
      limiter: 'search',
      handle: async ({ room: r, participantId }, p) => ({ results: await r.djSearch(participantId, p.query) }),
    })
    on('queue:search', {
      schema: queueSearchSchema,
      roles: 'player',
      limiter: 'search',
      handle: async ({ room: r, participantId }, p) => ({ results: await r.queueSearch(participantId, p.query) }),
    })
    on('queue:add', {
      schema: queueAddSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) => ({ queue: r.queueAdd(participantId, p.candidateId) }),
    })
    on('queue:remove', {
      schema: queueRemoveSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) => ({ queue: r.queueRemove(participantId, p.trackId) }),
    })
    on('queue:get', {
      schema: null,
      roles: 'player',
      handle: ({ room: r, participantId }) => ({ queue: r.queueGet(participantId) }),
    })
    on('dj:selectTrack', {
      schema: djSelectTrackSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) => r.djSelectTrack(participantId, p),
    })
    on('dj:review', {
      schema: djReviewSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) =>
        r.dispatchOrThrow({ type: 'REVIEW_DECISION', by: participantId, reviewId: p.reviewId, accept: p.accept }),
    })

    on('reaction:send', {
      schema: reactionSchema,
      roles: 'player',
      limiter: 'reaction',
      handle: ({ room: r, participantId }, p) => r.react(participantId, p.emoji),
    })
    on('answer:vote', {
      schema: answerVoteSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) =>
        r.dispatchOrThrow({ type: 'VOTE_ANSWER', by: participantId, voteId: p.voteId, accept: p.accept }),
    })
    on('answer:dispute', {
      schema: answerDisputeSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) =>
        r.dispatchOrThrow({ type: 'DISPUTE_ANSWER', by: participantId, attemptId: p.attemptId, criterion: p.criterion }),
    })

    // ── buzzer / answers ──
    on('buzz', {
      schema: buzzSchema,
      roles: 'player',
      limiter: 'buzz',
      handle: ({ room: r, participantId }, p) => r.buzz(participantId, p.windowId, p.buzzId),
    })
    on('answer:submit', {
      schema: answerSubmitSchema,
      roles: 'player',
      handle: ({ room: r, participantId }, p) =>
        r.dispatchOrThrow({ type: 'SUBMIT_ANSWER', playerId: participantId, attemptId: p.attemptId, answer: p.answer }),
    })

    // ── playback device ──
    on('playback:report', {
      schema: playbackReportSchema,
      roles: 'any',
      handle: ({ room: r, participantId }, p) =>
        r.dispatchOrThrow({
          type: 'PLAYBACK_REPORT',
          from: participantId,
          commandId: p.commandId,
          roundNumber: p.roundNumber,
          status: p.status,
          ...(p.positionMs !== undefined ? { positionMs: p.positionMs } : {}),
          ...(p.errorCode !== undefined ? { errorCode: p.errorCode } : {}),
        }),
    })

    if (session.role === 'player') measureLatency(socket, (ms) => registry.get(session.roomId)?.reportLatency(session.participantId, ms))

    socket.on('disconnect', () => {
      registry.get(session.roomId)?.detach(connection)
    })

    socket.join(`room:${room.roomId}`)
    room.attach(connection)
  })
}

function registerHandler<E extends EventName, P>(
  socket: GameSocket,
  event: E,
  spec: HandlerSpec<E, P>,
  deps: { registry: RoomRegistry; sessions: SessionStore; limiters: SocketLimiters; log: Logger },
): void {
  const raw = socket as unknown as RawListenerTarget
  raw.on(event, (...args: unknown[]) => {
    const last = args[args.length - 1]
    const ack = typeof last === 'function' ? (last as (res: Ack<AckDataOf<E>>) => void) : null
    const payload: unknown = ack ? (args.length >= 2 ? args[0] : undefined) : args[0]
    const reply = (res: Ack<AckDataOf<E>>): void => {
      if (ack) ack(res)
    }
    const fail = (err: unknown): void => {
      if (!(err instanceof AppError)) deps.log.error({ err, event }, 'socket handler failed')
      else if (err.code === 'INTERNAL') deps.log.error({ event, detail: err.publicMessage }, 'socket handler failed (internal)')
      // toApiError never forwards a message for INTERNAL.
      reply({ ok: false, error: toApiError(err) })
    }
    try {
      const now = monotonicMs()
      if (!deps.limiters.generic.take(now)) throw new AppError('RATE_LIMITED')
      if (spec.limiter && !deps.limiters[spec.limiter].take(now)) throw new AppError('RATE_LIMITED')

      const session = socket.data.session
      if (!deps.sessions.isActive(session.tokenHash)) {
        socket.disconnect(true)
        throw new AppError('UNAUTHORIZED')
      }
      const room = deps.registry.get(session.roomId)
      if (!room) throw new AppError('ROOM_CLOSED')
      if (spec.roles === 'player' && session.role !== 'player') throw new AppError('UNAUTHORIZED')

      let parsed: P
      if (spec.schema) {
        const result = spec.schema.safeParse(payload)
        if (!result.success) throw new AppError('INVALID_PAYLOAD')
        parsed = result.data
      } else {
        parsed = undefined as P
      }

      const ctx: HandlerContext = { socket, session, room, participantId: session.participantId }
      const out = spec.handle(ctx, parsed)
      if (out instanceof Promise) {
        out.then((data) => reply({ ok: true, data }), fail)
      } else {
        reply({ ok: true, data: out })
      }
    } catch (err) {
      fail(err)
    }
  })
}

/**
 * Round-trip latency from Engine.IO heartbeats (server ping → client pong). Diagnostics only:
 * never used to decide a buzz winner.
 */
function measureLatency(socket: GameSocket, report: (ms: number) => void): void {
  let pingAt: number | null = null
  const conn = socket.conn as unknown as RawListenerTarget
  conn.on('packetCreate', (packet: unknown) => {
    if (isPacket(packet, 'ping')) pingAt = monotonicMs()
  })
  conn.on('packet', (packet: unknown) => {
    if (isPacket(packet, 'pong') && pingAt != null) {
      const rtt = monotonicMs() - pingAt
      pingAt = null
      report(rtt)
    }
  })
}

function isPacket(packet: unknown, type: string): boolean {
  return typeof packet === 'object' && packet !== null && (packet as { type?: unknown }).type === type
}
