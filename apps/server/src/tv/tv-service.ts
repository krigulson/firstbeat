import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Logger } from 'pino'
import {
  LgTvError,
  discoverLgTvs,
  isPrivateLanHost,
  openUrlOnLgTv,
  type DiscoveredTv,
  type LgOpenFailure,
  type OpenUrlOptions,
  type OpenUrlResult,
} from './lg-webos'

/** A TV the host can send TV mode to. Never contains the pairing key. */
export interface TvDevice {
  id: string
  name: string
  host: string
  /** Paired before: the TV will not ask again. */
  paired: boolean
}

export type TvOpenResult = { result: 'opened' } | { result: LgOpenFailure | 'not_found' | 'busy' | 'no_lan_address' }

interface PairedTv {
  id: string
  name: string
  host: string
  /** Secret that lets this server control the TV without asking. Stored with file mode 0600. */
  clientKey: string
  fingerprint: string | null
  pairedAt: string
}

export interface PairingStore {
  load(): Promise<PairedTv[]>
  save(tvs: PairedTv[]): Promise<void>
}

/** JSON file outside the repository (default ~/.firstbeat/tvs.json), readable only by this user. */
export function filePairingStore(path: string): PairingStore {
  return {
    async load() {
      try {
        const data: unknown = JSON.parse(await readFile(path, 'utf8'))
        return Array.isArray(data) ? (data as PairedTv[]) : []
      } catch {
        return []
      }
    },
    async save(tvs) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await writeFile(path, JSON.stringify(tvs, null, 2), { mode: 0o600 })
      await chmod(path, 0o600)
    },
  }
}

export function memoryPairingStore(initial: PairedTv[] = []): PairingStore & { tvs: PairedTv[] } {
  const store = {
    tvs: [...initial],
    load: async () => [...store.tvs],
    save: async (tvs: PairedTv[]) => {
      store.tvs = [...tvs]
    },
  }
  return store
}

export interface TvServiceDeps {
  store: PairingStore
  logger: Logger
  discover?: () => Promise<DiscoveredTv[]>
  openUrl?: (options: OpenUrlOptions) => Promise<OpenUrlResult>
  now?: () => number
}

const DISCOVERY_CACHE_MS = 15_000

/**
 * "Show on TV": finds LG webOS TVs on the home network and opens TV mode in their browser. The first
 * time, the TV asks to allow the connection; the resulting key is remembered so later games are one
 * click. Only private LAN addresses are ever contacted.
 */
export class TvService {
  private lastDiscovery: { at: number; tvs: DiscoveredTv[] } | null = null
  private manual = new Map<string, DiscoveredTv>()
  private readonly inFlight = new Set<string>()
  private readonly now: () => number

  constructor(private readonly deps: TvServiceDeps) {
    this.now = deps.now ?? Date.now
  }

  async devices(refresh = false): Promise<TvDevice[]> {
    const paired = await this.deps.store.load()
    let discovered: DiscoveredTv[]
    if (!refresh && this.lastDiscovery && this.now() - this.lastDiscovery.at < DISCOVERY_CACHE_MS) {
      discovered = this.lastDiscovery.tvs
    } else {
      discovered = await (this.deps.discover ?? (() => discoverLgTvs()))().catch(() => [])
      this.lastDiscovery = { at: this.now(), tvs: discovered }
    }
    const byId = new Map<string, TvDevice>()
    for (const tv of [...discovered, ...this.manual.values()]) {
      if (!isPrivateLanHost(tv.host)) continue
      const known = paired.find((p) => p.id === tv.id || p.host === tv.host)
      byId.set(tv.id, { id: tv.id, name: known?.name ?? tv.name, host: tv.host, paired: !!known })
    }
    // Paired TVs that did not answer the search (multicast is lossy) are still offered.
    for (const p of paired) {
      if (![...byId.values()].some((d) => d.id === p.id || d.host === p.host)) {
        byId.set(p.id, { id: p.id, name: p.name, host: p.host, paired: true })
      }
    }
    return [...byId.values()]
  }

  /** Adds a TV by its IP address (when the network search cannot see it). */
  addManual(host: string): TvDevice | null {
    if (!isPrivateLanHost(host)) return null
    const tv: DiscoveredTv = { id: `lg:${host}`, host, name: `LG TV (${host})` }
    this.manual.set(tv.id, tv)
    return { ...tv, paired: false }
  }

  async open(deviceId: string, url: string, onPrompt?: () => void): Promise<TvOpenResult> {
    const devices = await this.devices()
    const device = devices.find((d) => d.id === deviceId)
    if (!device) return { result: 'not_found' }
    if (this.inFlight.has(device.id)) return { result: 'busy' }
    this.inFlight.add(device.id)
    try {
      const paired = await this.deps.store.load()
      const known = paired.find((p) => p.id === device.id || p.host === device.host)
      const res = await (this.deps.openUrl ?? openUrlOnLgTv)({
        host: device.host,
        url,
        clientKey: known?.clientKey ?? null,
        fingerprint: known?.fingerprint ?? null,
        onPrompt,
      })
      const others = paired.filter((p) => p !== known)
      await this.deps.store.save([
        ...others,
        {
          id: device.id,
          name: device.name,
          host: device.host,
          clientKey: res.clientKey,
          fingerprint: res.fingerprint,
          pairedAt: known?.pairedAt ?? new Date(this.now()).toISOString(),
        },
      ])
      return { result: 'opened' }
    } catch (err) {
      const reason: LgOpenFailure = err instanceof LgTvError ? err.reason : 'failed'
      // Never log the pairing key; the error messages do not contain it.
      this.deps.logger.warn({ tv: device.host, reason, err: err instanceof Error ? err.message : String(err) }, 'show on TV failed')
      return { result: reason }
    } finally {
      this.inFlight.delete(device.id)
    }
  }
}
