/**
 * Storage for Spotify OAuth tokens, keyed by the FIRSTBEAT session that connected the account.
 * Tokens are secrets: never log them, never send them to a browser.
 */
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface SpotifyTokenSet {
  accessToken: string
  refreshToken: string
  /** Epoch ms when the access token expires. */
  expiresAt: number
  /** Space-separated scopes actually granted. */
  scope: string
  /**
   * Epoch ms of the user's authorization. Spotify refresh tokens expire a fixed time after
   * authorization; refreshing does not extend that.
   */
  authorizedAt: number
}

export interface SpotifyTokenStore {
  get(sessionKey: string): Promise<SpotifyTokenSet | null>
  set(sessionKey: string, tokens: SpotifyTokenSet): Promise<void>
  delete(sessionKey: string): Promise<void>
}

const INSPECT = Symbol.for('nodejs.util.inspect.custom')

/**
 * Process-local store (default). Tokens are lost on restart, which simply means "reconnect".
 * Serializing or inspecting the store never prints tokens.
 */
export class InMemorySpotifyTokenStore implements SpotifyTokenStore {
  readonly #tokens = new Map<string, SpotifyTokenSet>()

  async get(sessionKey: string): Promise<SpotifyTokenSet | null> {
    const t = this.#tokens.get(sessionKey)
    return t ? { ...t } : null
  }

  async set(sessionKey: string, tokens: SpotifyTokenSet): Promise<void> {
    this.#tokens.set(sessionKey, { ...tokens })
  }

  async delete(sessionKey: string): Promise<void> {
    this.#tokens.delete(sessionKey)
  }

  get size(): number {
    return this.#tokens.size
  }

  toJSON(): { sessions: number } {
    return { sessions: this.#tokens.size }
  }

  toString(): string {
    return `InMemorySpotifyTokenStore(${this.#tokens.size} sessions)`
  }

  [INSPECT](): string {
    return this.toString()
  }
}

/**
 * Keeps tokens in a JSON file (mode 0600, directory 0700) so a connected Spotify account survives
 * rooms closing and server restarts. Meant for a private home server: the file holds a refresh token
 * that can control the account's playback, so it lives outside the repository (~/.firstbeat).
 */
export class FileSpotifyTokenStore implements SpotifyTokenStore {
  readonly #path: string
  #cache: Map<string, SpotifyTokenSet> | null = null
  #writing: Promise<void> = Promise.resolve()

  constructor(path: string) {
    this.#path = path
  }

  async #load(): Promise<Map<string, SpotifyTokenSet>> {
    if (this.#cache) return this.#cache
    try {
      const data: unknown = JSON.parse(await readFile(this.#path, 'utf8'))
      const entries = data && typeof data === 'object' ? Object.entries(data as Record<string, SpotifyTokenSet>) : []
      this.#cache = new Map(entries.filter(([, t]) => t && typeof t.refreshToken === 'string'))
    } catch {
      this.#cache = new Map()
    }
    return this.#cache
  }

  #persist(map: Map<string, SpotifyTokenSet>): Promise<void> {
    const json = JSON.stringify(Object.fromEntries(map), null, 2)
    const write = async () => {
      await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 })
      const tmp = `${this.#path}.tmp`
      await writeFile(tmp, json, { mode: 0o600 })
      await chmod(tmp, 0o600)
      await rename(tmp, this.#path)
    }
    this.#writing = this.#writing.then(write, write)
    return this.#writing
  }

  async get(sessionKey: string): Promise<SpotifyTokenSet | null> {
    const t = (await this.#load()).get(sessionKey)
    return t ? { ...t } : null
  }

  async set(sessionKey: string, tokens: SpotifyTokenSet): Promise<void> {
    const map = await this.#load()
    map.set(sessionKey, { ...tokens })
    await this.#persist(map)
  }

  async delete(sessionKey: string): Promise<void> {
    const map = await this.#load()
    if (map.delete(sessionKey)) await this.#persist(map)
  }

  toJSON(): { file: true } {
    return { file: true }
  }

  toString(): string {
    return 'FileSpotifyTokenStore'
  }

  [INSPECT](): string {
    return this.toString()
  }
}

