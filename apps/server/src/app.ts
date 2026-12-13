import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify'
import type { Logger } from 'pino'
import { Server } from 'socket.io'
import { createRoomEngine, restoreRoomEngine } from '@firstbeat/game-engine'
import { CatalogService } from './catalog/catalog-service'
import { SystemClock, type Clock } from './clock'
import type { ServerConfig } from './config'
import { AppError, httpStatusFor, toApiError } from './errors'
import { attachSocketGateway, type GameServer } from './gateway/socket-gateway'
import { registerApiRoutes } from './http/api-routes'
import { registerSpotifyRoutes } from './http/spotify-routes'
import { isSpaRoute, registerStaticFiles } from './http/static-files'
import { createLogger, stripQuery } from './logger'
import { InMemoryRoomRepository } from './persistence/in-memory-repository'
import { PostgresRoomRepository } from './persistence/postgres-repository'
import type { RoomRepository } from './persistence/repository'
import { createDefaultProviders } from './providers/default-providers'
import type { ProviderRegistry } from './providers/provider-registry'
import { RoomRegistry } from './rooms/room-registry'
import type { EngineFactory } from './rooms/types'
import { SessionStore } from './sessions/session-store'

/** Overridable collaborators (tests inject fakes / a manual clock). */
export interface ServerDeps {
  logger?: Logger
  clock?: Clock
  repository?: RoomRepository
  providers?: ProviderRegistry
  engineFactory?: EngineFactory
  /** Engine.IO heartbeat; also drives latency sampling. */
  pingIntervalMs?: number
  pingTimeoutMs?: number
  /** Join/create/spectate attempts per IP per minute. */
  roomEntryPerMinute?: number
  /** How often empty rooms are swept and dirty snapshots flushed. */
  maintenanceIntervalMs?: number
  persistDebounceMs?: number
}

export interface FirstbeatServer {
  fastify: FastifyInstance
  io: GameServer
  registry: RoomRegistry
  sessions: SessionStore
  repository: RoomRepository
  providers: ProviderRegistry
  clock: Clock
  /** Starts listening; resolves to the bound address (e.g. http://127.0.0.1:3001). */
  listen(port?: number, host?: string): Promise<string>
  /** Graceful shutdown: persist rooms, disconnect sockets, close HTTP and storage. */
  close(): Promise<void>
}

/** Fastify's typings lack hop counts; proxy-addr semantics: trust the first `n` hops. */
function toFastifyTrustProxy(value: ServerConfig['trustProxy']): boolean | string[] | ((addr: string, hop: number) => boolean) {
  if (typeof value === 'number') return (_addr, hop) => hop < value
  return value
}

/** Max JSON body (profiles, settings): generous, but bounded. */
const BODY_LIMIT_BYTES = 16 * 1024
/** Generic per-IP, per-route API budget. */
const API_REQUESTS_PER_MINUTE = 600
/** Max Socket.IO message size. */
const SOCKET_MAX_BUFFER_BYTES = 32 * 1024

export async function buildServer(config: ServerConfig, deps: ServerDeps = {}): Promise<FirstbeatServer> {
  const logger = deps.logger ?? createLogger(config)
  const clock = deps.clock ?? new SystemClock()
  const repository =
    deps.repository ??
    (config.databaseUrl ? new PostgresRoomRepository({ connectionString: config.databaseUrl }) : new InMemoryRoomRepository())
  await repository.init()
  const providers = deps.providers ?? createDefaultProviders(config, logger)
  const engineFactory: EngineFactory = deps.engineFactory ?? { create: createRoomEngine, restore: restoreRoomEngine }

  const loggerInstance: FastifyBaseLogger = logger
  const fastify: FastifyInstance = Fastify({
    loggerInstance,
    trustProxy: toFastifyTrustProxy(config.trustProxy),
    bodyLimit: BODY_LIMIT_BYTES,
  })

  const io: GameServer = new Server(fastify.server, {
    cors: { origin: config.webOrigins, methods: ['GET', 'POST'] },
    serveClient: false,
    maxHttpBufferSize: SOCKET_MAX_BUFFER_BYTES,
    pingInterval: deps.pingIntervalMs ?? 10_000,
    pingTimeout: deps.pingTimeoutMs ?? 8_000,
  })

  const sessions = new SessionStore(repository, logger)
  const catalog = new CatalogService(providers)
  const registry = new RoomRegistry({
    engineFactory,
    clock,
    logger,
    catalog,
    providers,
    repository,
    sessions,
    transportFor: (roomId) => ({
      emit: (event, ...args) => {
        io.to(`room:${roomId}`).emit(event, ...args)
      },
    }),
    timing: config.timing,
    maxRooms: config.maxRooms,
    emptyRoomTtlMs: config.emptyRoomTtlMs,
    persistDebounceMs: deps.persistDebounceMs ?? 500,
  })
  await registry.restore()

  attachSocketGateway(io, { registry, sessions, clock, logger })

  // ── HTTP hardening ──
  await fastify.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', ...(providers.spotify.gameplayEnabled ? ['https://i.scdn.co'] : [])],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        mediaSrc: ["'self'", 'blob:', 'data:'],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
  await fastify.register(cors, {
    origin: config.webOrigins,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  })
  // Coarse per-IP flood protection for the JSON API (room entry has its own stricter budget).
  await fastify.register(rateLimit, {
    global: true,
    max: API_REQUESTS_PER_MINUTE,
    timeWindow: 60_000,
    allowList: (request) => !(stripQuery(request.url) ?? '').startsWith('/api/'),
    errorResponseBuilder: (_request, context) =>
      Object.assign(new AppError('RATE_LIMITED'), { statusCode: context.statusCode }),
  })

  fastify.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      const status = 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : httpStatusFor(error.code)
      return reply.code(status).send({ error: toApiError(error) })
    }
    const status = typeof error.statusCode === 'number' ? error.statusCode : 500
    if (status === 429) return reply.code(429).send({ error: { code: 'RATE_LIMITED' } })
    if (status >= 400 && status < 500) {
      // Malformed JSON, body too large, unsupported media type…
      return reply.code(status).send({ error: { code: 'INVALID_PAYLOAD' } })
    }
    request.log.error({ err: error }, 'unhandled request error')
    return reply.code(500).send({ error: { code: 'INTERNAL' } })
  })

  await registerApiRoutes(fastify, {
    registry,
    sessions,
    providers,
    repository,
    roomEntryPerMinute: deps.roomEntryPerMinute ?? config.roomEntryPerMinute,
  })
  await registerSpotifyRoutes(fastify, {
    registry,
    sessions,
    providers,
    appBaseUrl: config.publicUrl ?? config.webOrigins[0] ?? '',
  })

  const webDistDir = config.webDistDir
  if (webDistDir) await registerStaticFiles(fastify, webDistDir)

  fastify.setNotFoundHandler((request, reply) => {
    if (webDistDir && isSpaRoute(request.method, request.url)) {
      return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').sendFile('index.html')
    }
    return reply.code(404).send({ error: { code: 'INVALID_PAYLOAD', message: 'not_found' } })
  })

  // ── maintenance: room GC + snapshot flush ──
  const maintenance = setInterval(() => {
    try {
      registry.sweep(clock.now())
    } catch (err) {
      logger.error({ err }, 'room sweep failed')
    }
    void registry.flushAll()
  }, deps.maintenanceIntervalMs ?? 15_000)
  maintenance.unref()

  fastify.addHook('preClose', (done) => {
    io.local.disconnectSockets(true)
    done()
  })
  fastify.addHook('onClose', (_instance, done) => {
    io.engine.close()
    done()
  })

  let closed = false
  return {
    fastify,
    io,
    registry,
    sessions,
    repository,
    providers,
    clock,
    async listen(port = config.port, host = config.host) {
      return fastify.listen({ port, host })
    },
    async close() {
      if (closed) return
      closed = true
      clearInterval(maintenance)
      await registry.persistAll().catch((err: unknown) => logger.error({ err }, 'final persist failed'))
      await fastify.close()
      await repository.close()
    },
  }
}
