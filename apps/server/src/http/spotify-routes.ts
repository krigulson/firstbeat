import { createHash, randomInt, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ROOM_CODE_ALPHABET } from '@firstbeat/shared'
import { roomPlaylistsSchema } from '@firstbeat/shared'
import type {
  GamePlaylistResponse,
  RoomPlaylist,
  SpotifyDevicesResponse,
  SpotifyLinkResponse,
  SpotifyPlaylistsResponse,
  SpotifyStatusResponse,
} from '@firstbeat/shared'
import { AppError } from '../errors'
import type { ProviderRegistry } from '../providers/provider-registry'
import type { RoomRegistry } from '../rooms/room-registry'
import type { RoomRuntime } from '../rooms/room-runtime'
import { FailedLookupThrottle } from '../security/lookup-throttle'
import { isServerMachine } from './local-machine'
import type { Session, SessionStore } from '../sessions/session-store'
import { parseOrThrow, requireBearerSession } from './validation'

export interface SpotifyRouteDeps {
  registry: RoomRegistry
  sessions: SessionStore
  providers: ProviderRegistry
  /** Base URL of the web app to return to after the OAuth callback ('' = this server). */
  appBaseUrl: string
  now?: () => number
}

export type { SpotifyStatusResponse }

const callbackQuerySchema = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(512).optional(),
  error: z.string().max(256).optional(),
})

const ROOM_KEY_PREFIX = 'room:'

/** A Spotify Connect device id (opaque), or null for "automatic". */
const deviceSchema = z.object({ deviceId: z.string().min(1).max(200).nullable() }).strict()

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

export const SPOTIFY_LINK_TTL_MS = 10 * 60_000
/**
 * Short path of a connect link: `http://127.0.0.1:3001/api/sp/K7F8QX2M`. It MUST stay under `/api/`:
 * the web app's service worker answers every other navigation on that origin with the app shell, so a
 * link outside `/api/` would open FIRSTBEAT instead of reaching this server route.
 */
export const SHORT_LINK_PREFIX = '/api/sp/'
export const SPOTIFY_LINK_CODE_LENGTH = 8
const MAX_SPOTIFY_LINKS = 200
/** Unknown/expired link codes per minute (server-wide) before /start pauses for 30 s. */
const LINK_FAILURES_PER_MINUTE = 20

/**
 * One-time "connect Spotify" links (D-014). Spotify only accepts plain-http redirect URIs on a
 * loopback address, so on a home network the host's phone cannot complete the sign-in itself: it
 * asks for a link, and the host opens it in a browser on the computer running the server. Opening
 * the link starts the normal PKCE flow in THAT browser (state cookie included) for the host's room.
 *
 * A code is a bearer capability: 8 characters from the room-code alphabet (~8.5·10^11 values),
 * single use, 10 minutes, one live code per room, and failed lookups are throttled server-wide.
 */
export class SpotifyLinkCodes {
  private readonly links = new Map<string, { roomId: string | null; expiresAt: number }>()

  constructor(private readonly now: () => number) {}

  /** `roomId` null: a link for the server's account, issued before a room exists. */
  issue(roomId: string | null): { code: string; expiresAt: number } {
    const now = this.now()
    for (const [code, link] of this.links) {
      if (link.roomId === roomId || link.expiresAt <= now) this.links.delete(code)
    }
    while (this.links.size >= MAX_SPOTIFY_LINKS) {
      const oldest = this.links.keys().next().value
      if (oldest === undefined) break
      this.links.delete(oldest)
    }
    let code = randomLinkCode()
    while (this.links.has(code)) code = randomLinkCode()
    const expiresAt = now + SPOTIFY_LINK_TTL_MS
    this.links.set(code, { roomId, expiresAt })
    return { code, expiresAt }
  }

  /** Invalidates the code; undefined for unknown or expired codes. */
  consume(code: string): { roomId: string | null } | undefined {
    const link = this.links.get(code)
    if (!link) return undefined
    this.links.delete(code)
    return link.expiresAt > this.now() ? { roomId: link.roomId } : undefined
  }
}

function randomLinkCode(): string {
  let out = ''
  for (let i = 0; i < SPOTIFY_LINK_CODE_LENGTH; i++) out += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]
  return out
}

/** "k7f8-qx2m" → "K7F8QX2M"; null if it cannot be a link code. */
function normalizeLinkCode(raw: string): string | null {
  const code = raw.replace(/[\s-]/g, '').toUpperCase()
  if (code.length !== SPOTIFY_LINK_CODE_LENGTH) return null
  for (const ch of code) if (!ROOM_CODE_ALPHABET.includes(ch)) return null
  return code
}

/**
 * Spotify OAuth routes. Gated: unless SPOTIFY_GAMEPLAY_ENABLED=true and credentials are
 * configured, every route answers 403 PROVIDER_UNAVAILABLE with the policy note.
 */
export async function registerSpotifyRoutes(app: FastifyInstance, deps: SpotifyRouteDeps): Promise<void> {
  const { registry, sessions, providers } = deps
  const spotify = providers.spotify
  const now = deps.now ?? Date.now
  const links = new SpotifyLinkCodes(now)
  const linkThrottle = new FailedLookupThrottle(LINK_FAILURES_PER_MINUTE, now)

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

  /** The bearer session if the request has one (Spotify setup also works before a room exists). */
  const optionalSession = (request: FastifyRequest): Session | null =>
    request.headers.authorization ? requireBearerSession(request, sessions) : null

  /** OAuth state → room that started the sign-in (null: started before a room existed). */
  const stateRooms = new Map<string, string | null>()
  const rememberState = (state: string, roomId: string | null) => {
    stateRooms.set(state, roomId)
    while (stateRooms.size > 200) {
      const oldest = stateRooms.keys().next().value
      if (oldest === undefined) break
      stateRooms.delete(oldest)
    }
  }

  app.post('/api/spotify/authorize', async (request, reply) => {
    const auth = requireEnabled()
    const room = requireHost(requireBearerSession(request, sessions))
    const { authorizeUrl, state } = await auth.startAuthorization(spotify.sessionKeyForRoom(room.roomId))
    rememberState(state, room.roomId)
    reply.header('set-cookie', stateCookie(request, state, OAUTH_STATE_COOKIE_MAX_AGE_SEC))
    return { authorizeUrl }
  })

  /**
   * A one-time sign-in link. With a host session it belongs to that room; without one (the create
   * screen, before any room exists) it connects the server's Spotify account for all rooms. Either
   * way the sign-in itself happens in a browser on the server computer.
   */
  app.post('/api/spotify/link', async (request): Promise<SpotifyLinkResponse> => {
    requireEnabled()
    const session = optionalSession(request)
    const roomId = session ? requireHost(session).roomId : null
    const { code, expiresAt } = links.issue(roomId)
    const origin = spotify.connectOrigin ?? `${request.protocol}://${request.host}`
    return { url: `${origin}${SHORT_LINK_PREFIX}${code}`, code, expiresAt, sameDevice: isServerMachine(request.ip) }
  })

  // `/sp/:code` is the short form shown to people (typed on the server computer).
  const startHandler = async (request: FastifyRequest<{ Params: { code: string } }>, reply: FastifyReply) => {
    const auth = requireEnabled()
    if (linkThrottle.isLocked()) return redirectToResult(reply, deps.appBaseUrl, null, 'error')
    const code = normalizeLinkCode(request.params.code)
    const link = code ? links.consume(code) : undefined
    const room = link?.roomId ? registry.get(link.roomId) : null
    if (!link || (link.roomId && !room)) {
      linkThrottle.recordFailure()
      return redirectToResult(reply, deps.appBaseUrl, null, 'expired')
    }
    const sessionKey = room ? spotify.sessionKeyForRoom(room.roomId) : spotify.accountKey()
    const { authorizeUrl, state } = await auth.startAuthorization(sessionKey)
    rememberState(state, room?.roomId ?? null)
    reply.header('set-cookie', stateCookie(request, state, OAUTH_STATE_COOKIE_MAX_AGE_SEC))
    reply.header('Cache-Control', 'no-store')
    return reply.redirect(authorizeUrl, 302)
  }
  app.get<{ Params: { code: string } }>('/api/spotify/start/:code', startHandler)
  app.get<{ Params: { code: string } }>(`${SHORT_LINK_PREFIX}:code`, startHandler)

  app.get('/api/spotify/callback', async (request, reply) => {
    const auth = requireEnabled()
    const bound = readCookie(request.headers.cookie, OAUTH_STATE_COOKIE)
    // Single use either way: clear the binding cookie.
    reply.header('set-cookie', stateCookie(request, '', 0))
    const query = callbackQuerySchema.safeParse(request.query)
    if (!query.success || query.data.error || !query.data.code || !query.data.state) {
      return redirectToResult(reply, deps.appBaseUrl, null, 'error')
    }
    if (bound === null || !sameSecret(bound, query.data.state)) {
      request.log.warn('spotify callback rejected: OAuth state not bound to this browser')
      return redirectToResult(reply, deps.appBaseUrl, null, 'error')
    }
    let roomCode: string | null = null
    try {
      const startedIn = stateRooms.get(query.data.state) ?? null
      stateRooms.delete(query.data.state)
      const { sessionKey } = await auth.completeAuthorization({ state: query.data.state, code: query.data.code })
      const roomId = startedIn ?? (sessionKey.startsWith(ROOM_KEY_PREFIX) ? sessionKey.slice(ROOM_KEY_PREFIX.length) : null)
      const room = roomId ? registry.get(roomId) : null
      if (room) {
        roomCode = room.code
        await room.refreshProviderStatus()
      }
      return redirectToResult(reply, deps.appBaseUrl, roomCode, 'connected')
    } catch (err) {
      request.log.warn({ err }, 'spotify authorization failed')
      return redirectToResult(reply, deps.appBaseUrl, roomCode, 'error')
    }
  })

  app.get('/api/spotify/status', async (request): Promise<SpotifyStatusResponse> => {
    requireEnabled()
    const session = optionalSession(request)
    const room = session ? requireRoomSession(session) : null
    const sameDevice = isServerMachine(request.ip)
    const connected = room ? await spotify.isRoomConnected(room.roomId) : await spotify.isAccountConnected()
    const isHost = !!session && !!room && session.role === 'player' && room.isHost(session.participantId)
    if (room) await room.refreshProviderStatus()
    // Which device plays is shown to the host, or on the server computer itself (create screen).
    const showDevice = connected && (isHost || (!session && sameDevice))
    return {
      configured: spotify.configured,
      gameplayEnabled: spotify.gameplayEnabled,
      connected,
      device: showDevice ? await spotify.playbackDevice(room?.roomId ?? null) : null,
      sameDevice,
      canReadPlaylists: connected && (await spotify.canReadPlaylists()),
    }
  })

  app.get('/api/spotify/devices', async (request): Promise<SpotifyDevicesResponse> => {
    requireEnabled()
    const room = requireHost(requireBearerSession(request, sessions))
    return spotify.listDevices(room.roomId)
  })

  app.post('/api/spotify/device', async (request) => {
    requireEnabled()
    const room = requireHost(requireBearerSession(request, sessions))
    const { deviceId } = parseOrThrow(deviceSchema, request.body)
    spotify.selectDevice(room.roomId, deviceId)
    return { ok: true as const }
  })

  /**
   * The account's own playlists (song source picker): for a room's host, or on the server computer
   * itself (create screen). Playlist names are personal, so other devices do not get them.
   */
  app.get('/api/spotify/playlists', async (request): Promise<SpotifyPlaylistsResponse> => {
    requireEnabled()
    const session = optionalSession(request)
    if (session) requireHost(session)
    else if (!isServerMachine(request.ip)) throw new AppError('NOT_HOST')
    return spotify.listPlaylists()
  })

  /** The room's chosen playlists: host only (they reveal the song pool, so never public). */
  app.get('/api/spotify/room-playlists', async (request): Promise<{ playlists: RoomPlaylist[] }> => {
    requireEnabled()
    const room = requireHost(requireBearerSession(request, sessions))
    return { playlists: room.getPlaylists() }
  })

  app.post('/api/spotify/room-playlists', async (request) => {
    requireEnabled()
    const session = requireBearerSession(request, sessions)
    const room = requireHost(session)
    const { playlists } = parseOrThrow(z.object({ playlists: roomPlaylistsSchema }).strict(), request.body)
    room.setPlaylists(session.participantId, playlists)
    return { ok: true as const }
  })

  /** Host, after the game: save the game's songs as a private playlist (D-024). */
  app.post('/api/spotify/game-playlist', async (request): Promise<GamePlaylistResponse> => {
    requireEnabled()
    const session = requireBearerSession(request, sessions)
    const room = requireHost(session)
    return room.saveGamePlaylist(session.participantId)
  })

  /** Forgets the Spotify account: a room's host, or anyone on the server computer itself. */
  app.post('/api/spotify/disconnect', async (request) => {
    const auth = requireEnabled()
    const session = optionalSession(request)
    const room = session ? requireHost(session) : null
    if (!room && !isServerMachine(request.ip)) throw new AppError('NOT_HOST')
    await auth.disconnect(room ? spotify.sessionKeyForRoom(room.roomId) : spotify.accountKey())
    await room?.refreshProviderStatus()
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

/**
 * Ends the browser flow on the web app's `/spotify/:result` page. That page returns to the room when
 * this browser holds the host's session, and otherwise tells the host to go back to their phone.
 */
function redirectToResult(
  reply: FastifyReply,
  base: string,
  roomCode: string | null,
  result: 'connected' | 'error' | 'expired',
) {
  const query = roomCode ? `?room=${encodeURIComponent(roomCode)}` : ''
  return reply.redirect(`${base}/spotify/${result}${query}`, 302)
}
