/**
 * Storage for Spotify OAuth tokens, keyed by the FIRSTBEAT session that connected the account.
 * Tokens are secrets: never log them, never send them to a browser.
 */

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
