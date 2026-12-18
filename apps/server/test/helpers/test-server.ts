import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client'
import type {
  Ack,
  AvatarSpec,
  ClientToServerEvents,
  GameEvent,
  PlaybackCommand,
  PrivatePlayerState,
  PublicRoomState,
  RoomSettingsPatch,
  ServerToClientEvents,
  SessionResponse,
  SpectatorState,
} from '@firstbeat/shared'
import { buildServer, type FirstbeatServer, type ServerDeps } from '../../src/app'
import { loadConfig, type ServerConfig } from '../../src/config'
import type { AckDataOf } from '../../src/gateway/socket-gateway'

export type TestSocket = ClientSocket<ServerToClientEvents, ClientToServerEvents>

export interface TestServer {
  server: FirstbeatServer
  url: string
  close(): Promise<void>
}

export function testConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return { ...loadConfig({ NODE_ENV: 'test', WEB_DIST_DIR: '/nonexistent-firstbeat-dist' }), ...overrides }
}

export async function startTestServer(deps: ServerDeps = {}, config: ServerConfig = testConfig()): Promise<TestServer> {
  const server = await buildServer(config, { roomEntryPerMinute: 10_000, ...deps })
  const address = await server.listen(0, '127.0.0.1')
  return {
    server,
    url: address,
    close: () => server.close(),
  }
}

export const avatar = (hue = 200): AvatarSpec => ({ emoji: '🎧', hue })

export async function api<T = unknown>(
  url: string,
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(`${url}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
    redirect: 'manual',
  })
  const text = await res.text()
  let body: unknown = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // non-JSON body (HTML)
  }
  return { status: res.status, body: body as T, headers: res.headers }
}

export async function createRoom(url: string, name = 'Host', settings?: RoomSettingsPatch): Promise<SessionResponse> {
  const res = await api<SessionResponse>(url, '/api/rooms', {
    body: { profile: { name, avatar: avatar() }, ...(settings ? { settings } : {}) },
  })
  if (res.status !== 201) throw new Error(`createRoom failed: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body
}

export async function joinRoom(url: string, code: string, name: string, resumeToken?: string): Promise<SessionResponse> {
  const res = await api<SessionResponse>(url, `/api/rooms/${code}/join`, {
    body: { profile: { name, avatar: avatar(10) }, ...(resumeToken ? { resumeToken } : {}) },
  })
  if (res.status !== 200) throw new Error(`joinRoom failed: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body
}

export async function spectate(url: string, code: string): Promise<SessionResponse> {
  const res = await api<SessionResponse>(url, `/api/rooms/${code}/spectate`, { body: {} })
  if (res.status !== 200) throw new Error(`spectate failed: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Polls until `predicate` returns a truthy value (or throws after `timeoutMs`). */
export async function until<T>(predicate: () => T | null | undefined | false, timeoutMs = 3_000, label = 'condition'): Promise<T> {
  const start = Date.now()
  for (;;) {
    const value = predicate()
    if (value) return value
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`)
    await sleep(5)
  }
}

type RequestArgs<E extends keyof ClientToServerEvents> = Parameters<ClientToServerEvents[E]> extends [unknown]
  ? []
  : Parameters<ClientToServerEvents[E]> extends [infer P, unknown]
    ? [P]
    : never

/** A recorded payload received by a client (events and ack responses). */
export interface Received {
  kind: 'event' | 'ack'
  name: string
  payload: unknown
}

/** socket.io-client wrapper that records everything it receives. */
export class TestClient {
  readonly publicStates: PublicRoomState[] = []
  readonly privateStates: PrivatePlayerState[] = []
  readonly spectatorStates: SpectatorState[] = []
  readonly events: GameEvent[] = []
  readonly commands: PlaybackCommand[] = []
  readonly received: Received[] = []
  replaced = false
  ended: { reason: string } | null = null
  disconnected = false

  private constructor(
    readonly socket: TestSocket,
    readonly session: SessionResponse,
  ) {
    socket.on('state:public', (s) => this.publicStates.push(s))
    socket.on('state:private', (s) => this.privateStates.push(s))
    socket.on('state:spectator', (s) => this.spectatorStates.push(s))
    socket.on('game:event', (e) => this.events.push(e))
    socket.on('playback:command', (c) => this.commands.push(c))
    socket.on('session:replaced', () => {
      this.replaced = true
    })
    socket.on('session:ended', (p) => {
      this.ended = p
    })
    socket.on('disconnect', () => {
      this.disconnected = true
    })
    socket.onAny((name: string, ...args: unknown[]) => {
      this.received.push({ kind: 'event', name, payload: args[0] })
    })
  }

  static async connect(url: string, session: SessionResponse): Promise<TestClient> {
    const socket: TestSocket = ioClient(url, {
      auth: { token: session.token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    })
    const client = new TestClient(socket, session)
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve())
      socket.once('connect_error', (err) => reject(err))
    })
    // Public and private/spectator snapshots are separate frames: wait for both.
    await until(
      () =>
        client.publicStates.length > 0 &&
        (session.role === 'player' ? client.privateStates.length > 0 : client.spectatorStates.length > 0),
      3_000,
      'initial snapshots',
    )
    return client
  }

  get id(): string {
    return this.session.participantId
  }

  get state(): PublicRoomState {
    const s = this.publicStates[this.publicStates.length - 1]
    if (!s) throw new Error('no public state yet')
    return s
  }

  get priv(): PrivatePlayerState {
    const s = this.privateStates[this.privateStates.length - 1]
    if (!s) throw new Error('no private state yet')
    return s
  }

  /** Emits an event and resolves with its ack (also recorded in `received`). */
  request<E extends keyof ClientToServerEvents>(event: E, ...args: RequestArgs<E>): Promise<Ack<AckDataOf<E>>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`ack timeout for ${event}`)), 3_000)
      const emit = this.socket.emit.bind(this.socket) as unknown as (name: string, ...rest: unknown[]) => void
      emit(event, ...args, (res: Ack<AckDataOf<E>>) => {
        clearTimeout(timer)
        this.received.push({ kind: 'ack', name: event, payload: res })
        resolve(res)
      })
    })
  }

  /** Waits for a public state matching `predicate`. */
  waitForState(predicate: (s: PublicRoomState) => boolean, label = 'state', timeoutMs = 3_000): Promise<PublicRoomState> {
    return until(
      () => {
        const s = this.publicStates[this.publicStates.length - 1]
        return s && predicate(s) ? s : null
      },
      timeoutMs,
      label,
    )
  }

  waitForPhase(phase: PublicRoomState['phase'], timeoutMs = 3_000): Promise<PublicRoomState> {
    return this.waitForState((s) => s.phase === phase, `phase ${phase} (now ${this.publicStates.at(-1)?.phase})`, timeoutMs)
  }

  waitForPrivate(predicate: (s: PrivatePlayerState) => boolean, label = 'private state', timeoutMs = 3_000): Promise<PrivatePlayerState> {
    return until(
      () => {
        const s = this.privateStates[this.privateStates.length - 1]
        return s && predicate(s) ? s : null
      },
      timeoutMs,
      label,
    )
  }

  /**
   * Acts as a playback device: answers every playback command with the matching report
   * (prepare → ready, play/resume/play_on → playing, pause → paused, stop → stopped).
   */
  autoPlayback(options: { failPrepare?: () => boolean } = {}): void {
    this.socket.on('playback:command', (command) => {
      const status =
        command.action === 'prepare'
          ? options.failPrepare?.()
            ? 'error'
            : 'ready'
          : command.action === 'play' || command.action === 'resume' || command.action === 'play_on'
            ? 'playing'
            : command.action === 'pause'
              ? 'paused'
              : 'stopped'
      this.request('playback:report', {
        commandId: command.commandId,
        roundNumber: command.roundNumber,
        status,
        ...(status === 'error' ? { errorCode: 'audio_context_failed' } : {}),
      }).catch(() => undefined) // the device may already be gone (test closed it)
    })
  }

  close(): void {
    this.socket.disconnect()
  }
}
