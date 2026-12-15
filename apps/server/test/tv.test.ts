import { EventEmitter } from 'node:events'
import { pino } from 'pino'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'
import { LgTvError, isPrivateLanHost, openUrlOnLgTv, type SocketLike } from '../src/tv/lg-webos'
import { TvService, memoryPairingStore } from '../src/tv/tv-service'
import { api, createRoom, joinRoom, startTestServer, testConfig, type TestServer } from './helpers/test-server'

/** A fake LG TV socket: answers register / requests like webOS does. */
class FakeTv extends EventEmitter implements SocketLike {
  sent: Array<Record<string, unknown>> = []
  closed = false
  constructor(
    readonly url: string,
    private readonly tv: { fingerprint?: string; key?: string; reject?: boolean; silent?: boolean; refuse?: boolean },
  ) {
    super()
    setTimeout(() => {
      if (tv.refuse) {
        this.emit('error', new Error('ECONNREFUSED'))
        return
      }
      this.emit('upgrade', { socket: { getPeerCertificate: () => ({ fingerprint256: tv.fingerprint ?? 'FP:AA' }) } })
      this.emit('open')
    }, 0)
  }
  override on(event: string, listener: (...args: never[]) => void): this {
    return super.on(event, listener as (...args: unknown[]) => void)
  }
  send(data: string): void {
    const msg = JSON.parse(data) as Record<string, unknown>
    this.sent.push(msg)
    const reply = (m: unknown) => setTimeout(() => this.emit('message', JSON.stringify(m)), 0)
    if (msg.type === 'register') {
      if (this.tv.silent) return
      const payload = msg.payload as Record<string, unknown>
      if (this.tv.reject) {
        reply({ type: 'error', id: 'register_0', error: '403 User denied access' })
        return
      }
      if (payload['client-key'] !== this.tv.key) reply({ type: 'response', id: 'register_0', payload: { pairingType: 'PROMPT', returnValue: true } })
      reply({ type: 'registered', id: 'register_0', payload: { 'client-key': this.tv.key ?? 'KEY-1' } })
    } else if (msg.type === 'request') {
      reply({ type: 'response', id: msg.id, payload: { returnValue: true } })
    }
  }
  close(): void {
    this.closed = true
    this.emit('close')
  }
}

function tvFactory(tv: ConstructorParameters<typeof FakeTv>[1], wssRefuses = false) {
  const sockets: FakeTv[] = []
  return {
    sockets,
    factory: (url: string) => {
      const s = new FakeTv(url, url.startsWith('wss') && wssRefuses ? { refuse: true } : tv)
      sockets.push(s)
      return s
    },
  }
}

describe('LG webOS control', () => {
  it('pairs on first use (the TV asks) and opens the URL in the TV browser', async () => {
    const { sockets, factory } = tvFactory({ key: 'KEY-1' })
    let prompted = 0
    const res = await openUrlOnLgTv({ host: '192.168.3.50', url: 'http://192.168.3.65:3001/tv/ABCDE', socketFactory: factory, onPrompt: () => prompted++ })
    expect(res).toEqual({ clientKey: 'KEY-1', fingerprint: 'FP:AA' })
    expect(prompted).toBe(1)
    const s = sockets[0]!
    expect(s.url).toBe('wss://192.168.3.50:3001')
    expect(s.sent[0]).toMatchObject({ type: 'register', id: 'register_0', payload: { pairingType: 'PROMPT' } })
    expect((s.sent[0]!.payload as Record<string, unknown>)['client-key']).toBeUndefined()
    expect(s.sent[1]).toMatchObject({ type: 'request', uri: 'ssap://system.launcher/open', payload: { target: 'http://192.168.3.65:3001/tv/ABCDE' } })
    expect(s.closed).toBe(true)
  })

  it('reuses the key without a prompt and falls back to ws:3000 for old firmware', async () => {
    const { sockets, factory } = tvFactory({ key: 'KEY-9' }, true)
    let prompted = 0
    const res = await openUrlOnLgTv({ host: '192.168.3.50', url: 'http://x/tv/A', clientKey: 'KEY-9', socketFactory: factory, onPrompt: () => prompted++ })
    expect(res.clientKey).toBe('KEY-9')
    expect(prompted).toBe(0)
    expect(sockets.map((s) => s.url)).toEqual(['wss://192.168.3.50:3001', 'ws://192.168.3.50:3000'])
    expect((sockets[1]!.sent[0]!.payload as Record<string, unknown>)['client-key']).toBe('KEY-9')
  })

  it('refuses a TV whose certificate changed, a rejected prompt and an unanswered prompt', async () => {
    const changed = tvFactory({ key: 'K', fingerprint: 'FP:EVIL' })
    await expect(openUrlOnLgTv({ host: '192.168.3.50', url: 'u', clientKey: 'K', fingerprint: 'FP:AA', socketFactory: changed.factory })).rejects.toMatchObject({ reason: 'cert_changed' })
    expect(changed.sockets[0]!.sent).toEqual([]) // nothing, not even the key, was sent

    const rejected = tvFactory({ reject: true })
    await expect(openUrlOnLgTv({ host: '192.168.3.50', url: 'u', socketFactory: rejected.factory })).rejects.toMatchObject({ reason: 'rejected' })

    const silent = tvFactory({ silent: true })
    await expect(openUrlOnLgTv({ host: '192.168.3.50', url: 'u', socketFactory: silent.factory, pairingTimeoutMs: 30 })).rejects.toBeInstanceOf(LgTvError)
  })

  it('only targets private LAN addresses', () => {
    for (const ok of ['192.168.3.50', '10.0.0.7', '172.20.1.2']) expect(isPrivateLanHost(ok), ok).toBe(true)
    for (const bad of ['127.0.0.1', '8.8.8.8', '172.32.0.1', '192.168.1.256', 'tv.local', '169.254.1.1']) expect(isPrivateLanHost(bad), bad).toBe(false)
  })
})

describe('TvService', () => {
  const logger = pino({ level: 'silent' })

  it('lists discovered and paired TVs without ever exposing the key, and remembers pairings', async () => {
    const store = memoryPairingStore()
    let opened: string | null = null
    const service = new TvService({
      store,
      logger,
      discover: async () => [{ id: 'lg:uuid-1', host: '192.168.3.50', name: 'LG webOS TV (192.168.3.50)' }],
      openUrl: async (o) => {
        opened = o.url
        return { clientKey: o.clientKey ?? 'NEW-KEY', fingerprint: 'FP:AA' }
      },
    })
    expect(await service.devices()).toEqual([{ id: 'lg:uuid-1', host: '192.168.3.50', name: 'LG webOS TV (192.168.3.50)', paired: false }])
    expect(await service.open('lg:uuid-1', 'http://192.168.3.65:3001/tv/ABCDE')).toEqual({ result: 'opened' })
    expect(opened).toBe('http://192.168.3.65:3001/tv/ABCDE')
    expect(store.tvs).toMatchObject([{ id: 'lg:uuid-1', clientKey: 'NEW-KEY', fingerprint: 'FP:AA' }])
    const listed = await service.devices()
    expect(listed[0]).toMatchObject({ paired: true })
    expect(JSON.stringify(listed)).not.toContain('NEW-KEY')
    expect(await service.open('lg:nope', 'u')).toEqual({ result: 'not_found' })
  })

  it('offers paired TVs the search missed, accepts manual LAN addresses only, and reports failures', async () => {
    const store = memoryPairingStore([{ id: 'lg:uuid-1', name: 'Living room', host: '192.168.3.50', clientKey: 'K', fingerprint: null, pairedAt: 'x' }])
    const service = new TvService({
      store,
      logger,
      discover: async () => [],
      openUrl: async () => {
        throw new LgTvError('unreachable', 'down')
      },
    })
    expect(await service.devices()).toEqual([{ id: 'lg:uuid-1', name: 'Living room', host: '192.168.3.50', paired: true }])
    expect(service.addManual('8.8.8.8')).toBeNull()
    expect(service.addManual('192.168.3.77')).toMatchObject({ id: 'lg:192.168.3.77', paired: false })
    expect((await service.devices()).map((d) => d.host)).toContain('192.168.3.77')
    expect(await service.open('lg:uuid-1', 'u')).toEqual({ result: 'unreachable' })
  })
})

describe('TV routes', () => {
  const servers: TestServer[] = []
  afterEach(async () => {
    for (const s of servers.splice(0)) await s.close()
  })

  it('lets only the host list TVs and open the room on one', async () => {
    let opened: string | null = null
    const tv = new TvService({
      store: memoryPairingStore(),
      logger: pino({ level: 'silent' }),
      discover: async () => [{ id: 'lg:uuid-1', host: '192.168.3.50', name: 'LG TV' }],
      openUrl: async (o) => {
        opened = o.url
        return { clientKey: 'K', fingerprint: null }
      },
    })
    const s = await startTestServer({ tv }, testConfig({ publicUrl: 'http://192.168.3.65:3001' }))
    servers.push(s)
    const host = await createRoom(s.url)
    const guest = await joinRoom(s.url, host.code, 'Guest')
    const as = (token: string) => ({ authorization: `Bearer ${token}` })

    expect((await api(s.url, '/api/tv/devices', { headers: as(guest.token) })).status).toBe(403)
    const list = await api<{ enabled: boolean; devices: unknown[] }>(s.url, '/api/tv/devices', { headers: as(host.token) })
    expect(list.body).toEqual({ enabled: true, devices: [{ id: 'lg:uuid-1', host: '192.168.3.50', name: 'LG TV', paired: false }] })

    const res = await api(s.url, '/api/tv/open', { headers: as(host.token), body: { deviceId: 'lg:uuid-1' } })
    expect(res.body).toEqual({ result: 'opened' })
    expect(opened).toBe(`http://192.168.3.65:3001/tv/${host.code}`)
    expect((await api(s.url, '/api/tv/open', { headers: as(guest.token), body: { deviceId: 'lg:uuid-1' } })).status).toBe(403)
    expect((await api(s.url, '/api/tv/devices', { headers: as(host.token), body: { host: '8.8.8.8' } })).status).toBe(400)
  })

  it('is off in tests by default and reports that', async () => {
    expect(loadConfig({ NODE_ENV: 'test' }).tvControl.enabled).toBe(false)
    expect(loadConfig({ NODE_ENV: 'production' }).tvControl.enabled).toBe(true)
    expect(loadConfig({ NODE_ENV: 'production', TV_CONTROL_ENABLED: 'false' }).tvControl.enabled).toBe(false)
    const s = await startTestServer()
    servers.push(s)
    const host = await createRoom(s.url)
    const list = await api(s.url, '/api/tv/devices', { headers: { authorization: `Bearer ${host.token}` } })
    expect(list.body).toEqual({ enabled: false, devices: [] })
  })
})
