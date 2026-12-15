/**
 * LG webOS TV control over the local network ("SSAP" over WebSocket, the protocol of LG's own phone
 * remote apps). FIRSTBEAT uses exactly one command: `ssap://system.launcher/open` with the TV-mode URL,
 * which opens it in the TV's web browser.
 *
 * - Discovery: SSDP M-SEARCH for `urn:lge-com:service:webos-second-screen:1`.
 * - Connection: wss://<tv>:3001 (webOS 6+; the TV uses a self-signed certificate) with a fallback to
 *   ws://<tv>:3000 for older firmware. The certificate is pinned on first pairing (trust on first use).
 * - Pairing: the first `register` makes the TV ask "allow?"; accepting returns a client key that later
 *   connections present, so the TV no longer asks.
 *
 * The registration payload (an app manifest signed by LG for remote apps) is the one used by Home
 * Assistant's aiowebostv (https://github.com/home-assistant-libs/aiowebostv, Apache-2.0).
 */
import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import type { TLSSocket } from 'node:tls'
import WebSocket from 'ws'

const SIGNATURE =
  'eyJhbGdvcml0aG0iOiJSU0EtU0hBMjU2Iiwia2V5SWQiOiJ0ZXN0LXNpZ25pbmctY2VydCIsInNpZ25hdHVyZVZlcnNpb24iOjF9.hrVRgjCwXVvE2OOSpDZ58hR' +
  '+59aFNwYDyjQgKk3auukd7pcegmE2CzPCa0bJ0ZsRAcKkCTJrWo5iDzNhMBWRyaMOv5zWSrthlf7G128qvIlpMT0YNY+n/FaOHE73uLrS/g7swl3/qH/BGFG2Hu4' +
  'RlL48eb3lLKqTt2xKHdCs6Cd4RMfJPYnzgvI4BNrFUKsjkcu+WD4OO2A27Pq1n50cMchmcaXadJhGrOqH5YmHdOCj5NSHzJYrsW0HPlpuAx/ECMeIZYDh6RMqaFM' +
  '2DXzdKX9NmmyqzJ3o/0lkk/N97gfVRLW5hA29yeAwaCViZNCP8iC9aO0q9fQojoa7NQnAtw=='

export const LG_REGISTRATION_PAYLOAD = {
  forcePairing: false,
  pairingType: 'PROMPT',
  manifest: {
    appVersion: '1.1',
    manifestVersion: 1,
    permissions: [
      'LAUNCH', 'LAUNCH_WEBAPP', 'APP_TO_APP', 'CLOSE', 'TEST_OPEN', 'TEST_PROTECTED', 'CONTROL_AUDIO',
      'CONTROL_DISPLAY', 'CONTROL_INPUT_JOYSTICK', 'CONTROL_INPUT_MEDIA_RECORDING', 'CONTROL_INPUT_MEDIA_PLAYBACK',
      'CONTROL_INPUT_TV', 'CONTROL_POWER', 'CONTROL_TV_SCREEN', 'READ_APP_STATUS', 'READ_CURRENT_CHANNEL',
      'READ_INPUT_DEVICE_LIST', 'READ_NETWORK_STATE', 'READ_RUNNING_APPS', 'READ_TV_CHANNEL_LIST',
      'WRITE_NOTIFICATION_TOAST', 'READ_POWER_STATE', 'READ_COUNTRY_INFO', 'CONTROL_INPUT_TEXT',
      'CONTROL_MOUSE_AND_KEYBOARD', 'READ_INSTALLED_APPS', 'READ_SETTINGS',
    ],
    signatures: [{ signature: SIGNATURE, signatureVersion: 1 }],
    signed: {
      appId: 'com.lge.test',
      created: '20140509',
      localizedAppNames: { '': 'LG Remote App', 'ko-KR': '리모컨 앱', 'zxx-XX': 'ЛГ Rэмotэ AПП' },
      localizedVendorNames: { '': 'LG Electronics' },
      permissions: [
        'TEST_SECURE', 'CONTROL_INPUT_TEXT', 'CONTROL_MOUSE_AND_KEYBOARD', 'READ_INSTALLED_APPS', 'READ_LGE_SDX',
        'READ_NOTIFICATIONS', 'SEARCH', 'WRITE_SETTINGS', 'WRITE_NOTIFICATION_ALERT', 'CONTROL_POWER',
        'READ_CURRENT_CHANNEL', 'READ_RUNNING_APPS', 'READ_UPDATE_INFO', 'UPDATE_FROM_REMOTE_APP',
        'READ_LGE_TV_INPUT_EVENTS', 'READ_TV_CURRENT_TIME',
      ],
      serial: '2f930e2d2cfe083771f68e4fe7bb07',
      vendorId: 'com.lge',
    },
  },
} as const

export const LG_SSDP_SEARCH_TARGET = 'urn:lge-com:service:webos-second-screen:1'

export interface DiscoveredTv {
  /** Stable id from the SSDP USN (uuid), else the address. */
  id: string
  host: string
  /** From the SSDP SERVER header / device description when available. */
  name: string
}

export type LgOpenFailure = 'unreachable' | 'rejected' | 'timeout' | 'cert_changed' | 'failed'

export class LgTvError extends Error {
  readonly reason: LgOpenFailure
  constructor(reason: LgOpenFailure, message: string) {
    super(message)
    this.name = 'LgTvError'
    this.reason = reason
  }
}

export interface LgConnection {
  /** Sends one request and resolves with its response payload (or rejects). */
  request(uri: string, payload?: unknown): Promise<Record<string, unknown>>
  close(): void
}

/** Anything that behaves like a `ws` WebSocket for the few events used here (tests inject fakes). */
export interface SocketLike {
  on(event: 'open' | 'close', listener: () => void): unknown
  on(event: 'message', listener: (data: unknown) => void): unknown
  on(event: 'error', listener: (err: Error) => void): unknown
  on(event: 'upgrade', listener: (res: { socket: unknown }) => void): unknown
  send(data: string): void
  close(): void
  terminate?(): void
}

export type SocketFactory = (url: string) => SocketLike

export const defaultSocketFactory: SocketFactory = (url) =>
  // The TV's certificate is self-signed: it is pinned by fingerprint after the first pairing instead.
  new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: 5_000 }) as unknown as SocketLike

export interface OpenUrlOptions {
  host: string
  url: string
  /** From an earlier pairing; without it the TV asks the user to allow the connection. */
  clientKey?: string | null
  /** SHA-256 certificate fingerprint pinned at pairing (wss only). */
  fingerprint?: string | null
  /** Called when the TV shows its "allow this device?" prompt. */
  onPrompt?: () => void
  socketFactory?: SocketFactory
  /** How long the user has to accept the prompt on the TV (default 60 s). */
  pairingTimeoutMs?: number
  connectTimeoutMs?: number
}

export interface OpenUrlResult {
  clientKey: string
  fingerprint: string | null
}

function parse(data: unknown): Record<string, unknown> | null {
  try {
    const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : String(data)
    const value: unknown = JSON.parse(text)
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Opens a socket (wss:3001, then ws:3000), checks the pinned certificate, and pairs/registers. */
async function connect(options: OpenUrlOptions): Promise<{ conn: LgConnection; clientKey: string; fingerprint: string | null }> {
  const factory = options.socketFactory ?? defaultSocketFactory
  const connectTimeout = options.connectTimeoutMs ?? 5_000
  const pairingTimeout = options.pairingTimeoutMs ?? 60_000

  const tryOpen = (url: string) =>
    new Promise<{ socket: SocketLike; fingerprint: string | null }>((resolve, reject) => {
      const socket = factory(url)
      let fingerprint: string | null = null
      const timer = setTimeout(() => {
        socket.terminate?.()
        reject(new LgTvError('unreachable', `no answer from ${url}`))
      }, connectTimeout)
      socket.on('upgrade', (res) => {
        const tls = res.socket as Partial<TLSSocket>
        fingerprint = typeof tls.getPeerCertificate === 'function' ? (tls.getPeerCertificate().fingerprint256 ?? null) : null
      })
      socket.on('open', () => {
        clearTimeout(timer)
        resolve({ socket, fingerprint })
      })
      socket.on('error', (err) => {
        clearTimeout(timer)
        reject(new LgTvError('unreachable', err.message))
      })
    })

  let opened: { socket: SocketLike; fingerprint: string | null }
  try {
    opened = await tryOpen(`wss://${options.host}:3001`)
  } catch {
    opened = await tryOpen(`ws://${options.host}:3000`)
  }
  const { socket, fingerprint } = opened
  if (options.fingerprint && fingerprint && options.fingerprint !== fingerprint) {
    socket.close()
    throw new LgTvError('cert_changed', 'the TV certificate differs from the paired one')
  }

  let seq = 0
  const waiting = new Map<string, { resolve: (m: Record<string, unknown>) => void; reject: (e: Error) => void }>()
  let registerHandler: ((m: Record<string, unknown>) => void) | null = null
  socket.on('message', (data) => {
    const msg = parse(data)
    if (!msg) return
    if (msg.id === 'register_0') {
      registerHandler?.(msg)
      return
    }
    const w = typeof msg.id === 'string' ? waiting.get(msg.id) : undefined
    if (!w) return
    waiting.delete(msg.id as string)
    if (msg.type === 'error') w.reject(new LgTvError('failed', String(msg.error ?? 'error')))
    else w.resolve(msg.payload && typeof msg.payload === 'object' ? (msg.payload as Record<string, unknown>) : {})
  })
  socket.on('close', () => {
    for (const w of waiting.values()) w.reject(new LgTvError('failed', 'connection closed'))
    waiting.clear()
  })

  const clientKey = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new LgTvError('timeout', 'the TV prompt was not answered')), pairingTimeout)
    registerHandler = (msg) => {
      const payload = (msg.payload ?? {}) as Record<string, unknown>
      if (msg.type === 'registered' && typeof payload['client-key'] === 'string') {
        clearTimeout(timer)
        resolve(payload['client-key'])
      } else if (msg.type === 'response' && payload.pairingType === 'PROMPT') {
        options.onPrompt?.()
      } else if (msg.type === 'error') {
        clearTimeout(timer)
        reject(new LgTvError('rejected', String(msg.error ?? 'pairing rejected')))
      }
    }
    const payload = options.clientKey
      ? { ...LG_REGISTRATION_PAYLOAD, 'client-key': options.clientKey }
      : LG_REGISTRATION_PAYLOAD
    socket.send(JSON.stringify({ type: 'register', id: 'register_0', payload }))
  }).catch((err: unknown) => {
    socket.close()
    throw err
  })

  const conn: LgConnection = {
    request(uri, payload = {}) {
      const id = `req_${++seq}`
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        socket.send(JSON.stringify({ type: 'request', id, uri, payload }))
        setTimeout(() => {
          if (waiting.delete(id)) reject(new LgTvError('failed', `${uri}: no response`))
        }, 8_000)
      })
    },
    close: () => socket.close(),
  }
  return { conn, clientKey, fingerprint }
}

/** Opens `url` in the TV's web browser. Resolves with the (new or confirmed) pairing. */
export async function openUrlOnLgTv(options: OpenUrlOptions): Promise<OpenUrlResult> {
  const { conn, clientKey, fingerprint } = await connect(options)
  try {
    const res = await conn.request('ssap://system.launcher/open', { target: options.url })
    if (res.returnValue === false) throw new LgTvError('failed', String(res.errorText ?? 'open failed'))
    return { clientKey, fingerprint: fingerprint ?? options.fingerprint ?? null }
  } finally {
    conn.close()
  }
}

function header(text: string, name: string): string | null {
  const m = new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(text)
  return m?.[1]?.trim() ?? null
}

/** SSDP search for LG webOS TVs on the local network. */
export function discoverLgTvs(
  options: { timeoutMs?: number; socket?: () => UdpSocket } = {},
): Promise<DiscoveredTv[]> {
  const timeoutMs = options.timeoutMs ?? 2_500
  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredTv>()
    let socket: UdpSocket
    try {
      socket = options.socket ? options.socket() : createSocket({ type: 'udp4', reuseAddr: true })
    } catch {
      resolve([])
      return
    }
    const finish = () => {
      try {
        socket.close()
      } catch {
        // already closed
      }
      resolve([...found.values()])
    }
    socket.on('error', finish)
    socket.on('message', (msg, rinfo) => {
      const text = msg.toString('utf8')
      const st = header(text, 'ST') ?? header(text, 'NT') ?? ''
      if (!st.toLowerCase().includes('webos-second-screen')) return
      const usn = header(text, 'USN') ?? ''
      const uuid = /uuid:([0-9a-f-]+)/i.exec(usn)?.[1]
      const server = header(text, 'SERVER') ?? ''
      const name = /webos/i.test(server) ? `LG webOS TV (${rinfo.address})` : `LG TV (${rinfo.address})`
      found.set(rinfo.address, { id: uuid ? `lg:${uuid}` : `lg:${rinfo.address}`, host: rinfo.address, name })
    })
    socket.bind(0, () => {
      const search = Buffer.from(
        `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${LG_SSDP_SEARCH_TARGET}\r\n\r\n`,
      )
      // Sent twice: UDP multicast is lossy.
      socket.send(search, 1900, '239.255.255.250')
      setTimeout(() => socket.send(search, 1900, '239.255.255.250'), 300)
    })
    setTimeout(finish, timeoutMs)
  })
}

/** Only private LAN addresses may be targeted (never loopback or the internet). */
export function isPrivateLanHost(host: string): boolean {
  return /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(host) &&
    host.split('.').every((p) => Number(p) <= 255)
}
