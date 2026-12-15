import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import type { IncomingMessage } from 'node:http'
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance } from 'fastify'
import type { Logger } from 'pino'
import { Server } from 'socket.io'
import { createRoomEngine, restoreRoomEngine } from '@firstbeat/game-engine'
import type { ServerInfoResponse } from '@firstbeat/shared'
import { CatalogService } from './catalog/catalog-service'
import { SystemClock, type Clock } from './clock'
import type { ServerConfig } from './config'
import { AppError, httpStatusFor, toApiError } from './errors'
import { attachSocketGateway, type GameServer } from './gateway/socket-gateway'
import { registerApiRoutes } from './http/api-routes'
import { lanOrigins } from './http/local-machine'
import { registerSpotifyRoutes } from './http/spotify-routes'
import { registerTvRoutes } from './http/tv-routes'
import { TvService, filePairingStore } from './tv/tv-service'
import { isSpaRoute, registerStaticFiles } from './http/static-files'
import { createLogger, stripQuery } from './logger'
import { InMemoryRoomRepository } from './persistence/in-memory-repository'
import { PostgresRoomRepository } from './persistence/postgres-repository'
import type { RoomRepository } from './persistence/repository'
import { createDefaultProviders } from './providers/default-providers'
import type { ProviderRegistry } from './providers/provider-registry'
import { RoomRegistry } from './rooms/room-registry'
import type { EngineFactory } from './rooms/types'
import { clientKey, compileTrustProxy } from './security/client-ip'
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
  /** "Show on TV"; defaults to LG webOS control when TV_CONTROL_ENABLED (null = off). */
  tv?: TvService | null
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

/** ws:/wss: equivalents of the configured web origins (Socket.IO from a separately served SPA). */
function websocketOrigins(origins: readonly string[]): string[] {
  const out = new Set<string>()
  for (const origin of origins) {
    try {
      const url = new URL(origin)
      if (url.protocol === 'https:') out.add(`wss://${url.host}`)
      else if (url.protocol === 'http:') out.add(`ws://${url.host}`)
    } catch {
      // origins are validated by the config schema
    }
  }
  return [...out]
}

/** host[:port] (name, IPv4 or bracketed IPv6) — anything else is never reflected into the CSP. */
const SAFE_HOST = /^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/

/**
 * CSP source for WebSockets to the host that served the page. Modern browsers match ws:/wss: with
 * 'self'; older WebKit does not, and players join home servers via changing LAN addresses, so the
 * page's own host is added explicitly (strictly validated; a bad Host header yields 'self').
 */
function sameHostWebSocket(scheme: 'ws' | 'wss') {
  return (req: IncomingMessage): string => {
    const host = req.headers.host
    return typeof host === 'string' && SAFE_HOST.test(host) ? `${scheme}://${host}` : "'self'"
  }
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
  // One compiled trust function for HTTP (request.ip / protocol) and the Socket.IO handshake.
  const trustProxy = compileTrustProxy(config.trustProxy)
  const fastify: FastifyInstance = Fastify({
    loggerInstance,
    trustProxy: config.trustProxy === false ? false : trustProxy,
    bodyLimit: BODY_LIMIT_BYTES,
  })

  const io: GameServer = new Server(fastify.server, {
    cors: { origin: config.webOrigins, methods: ['GET', 'POST'] },
    serveClient: false,
    maxHttpBufferSize: SOCKET_MAX_BUFFER_BYTES,
    pingInterval: deps.pingIntervalMs ?? 10_000,
    pingTimeout: deps.pingTimeoutMs ?? 8_000,
  })

  const sessions = new SessionStore(repository, logger, () => clock.now())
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
    maxRoomsPerCreator: config.maxRoomsPerIp,
    emptyRoomTtlMs: config.emptyRoomTtlMs,
    unclaimedRoomTtlMs: config.unclaimedRoomTtlMs,
    persistDebounceMs: deps.persistDebounceMs ?? 500,
  })
  await registry.restore()

  attachSocketGateway(io, { registry, sessions, clock, logger, trustProxy, maxSocketsPerIp: config.maxSocketsPerIp })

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
        // Only this server (+ the configured web origins), never arbitrary ws:/wss: hosts.
        connectSrc: [
          "'self'",
          sameHostWebSocket('ws'),
          sameHostWebSocket('wss'),
          ...websocketOrigins([...config.webOrigins, ...(config.publicUrl ? [config.publicUrl] : [])]),
        ],
        mediaSrc: ["'self'", 'blob:', 'data:'],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    // COOP and Origin-Agent-Cluster are only honoured in secure contexts; on plain HTTP via a LAN
    // address (how friends join a home server) browsers log a console error/warning for each page.
    // Both are added below for HTTPS requests only.
    crossOriginOpenerPolicy: false,
    originAgentCluster: false,
  })
  fastify.addHook('onRequest', async (request, reply) => {
    if (request.protocol !== 'https') return
    reply.header('Cross-Origin-Opener-Policy', 'same-origin')
    reply.header('Origin-Agent-Cluster', '?1')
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
    keyGenerator: (request) => clientKey(request.ip),
    allowList: (request) => !(stripQuery(request.url) ?? '').startsWith('/api/'),
    errorResponseBuilder: (_request, context) =>
      Object.assign(new AppError('RATE_LIMITED'), { statusCode: context.statusCode }),
  })

  fastify.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      if (error.code === 'INTERNAL') request.log.error({ detail: error.publicMessage }, 'request failed (internal)')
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
    clock,
    roomEntryPerMinute: deps.roomEntryPerMinute ?? config.roomEntryPerMinute,
    failedLookupsPerMinute: config.failedLookupsPerMinute,
  })
  await registerSpotifyRoutes(fastify, {
    registry,
    sessions,
    providers,
    // When this server serves the web app, return to it on the same origin as the callback.
    appBaseUrl: config.publicUrl ?? (config.webDistDir ? '' : (config.webOrigins[0] ?? '')),
    now: () => clock.now(),
  })

  const shareOrigins = (): string[] => {
    if (config.publicUrl) return [config.publicUrl]
    const address = fastify.server.address()
    const port = address && typeof address === 'object' ? address.port : config.port
    return lanOrigins(port)
  }
  fastify.get('/api/server-info', async (): Promise<ServerInfoResponse> => ({ lanOrigins: shareOrigins() }))

  const tv =
    deps.tv !== undefined
      ? deps.tv
      : config.tvControl.enabled
        ? new TvService({ store: filePairingStore(config.tvControl.pairingFile), logger })
        : null
  await registerTvRoutes(fastify, { registry, sessions, tv, shareOrigin: () => shareOrigins()[0] ?? null })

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
