import type { Logger } from 'pino'
import type { RoomRepository, SessionRecord, SessionRole, StoredSession } from '../persistence/repository'
import { generateSessionToken, hashToken } from '../security/tokens'

export interface Session extends SessionRecord {
  readonly tokenHash: string
}

/**
 * Maps SHA-256(token) → session. Raw tokens are returned exactly once (to the REST caller)
 * and never stored or logged.
 */
export class SessionStore {
  private readonly byHash = new Map<string, Session>()

  constructor(
    private readonly repository: RoomRepository,
    private readonly logger: Logger,
  ) {}

  /** Creates a session and persists its hash. Returns the raw bearer token. */
  async issue(roomId: string, participantId: string, role: SessionRole): Promise<{ token: string; session: Session }> {
    const token = generateSessionToken()
    const tokenHash = hashToken(token)
    const session: Session = { tokenHash, roomId, participantId, role }
    this.byHash.set(tokenHash, session)
    await this.repository.saveSession(session)
    return { token, session }
  }

  resolve(token: unknown): Session | null {
    if (typeof token !== 'string' || token.length < 16 || token.length > 256) return null
    return this.byHash.get(hashToken(token)) ?? null
  }

  /** False once the session was revoked (kicked, left, room closed). */
  isActive(tokenHash: string): boolean {
    return this.byHash.has(tokenHash)
  }

  /** Revokes every session of one participant (e.g. kicked or left). */
  revokeParticipant(roomId: string, participantId: string): void {
    for (const [hash, s] of this.byHash) {
      if (s.roomId === roomId && s.participantId === participantId) this.revokeHash(hash)
    }
  }

  /** Drops every session of a room from memory (the repository deletes them with the room). */
  forgetRoom(roomId: string): void {
    for (const [hash, s] of this.byHash) if (s.roomId === roomId) this.byHash.delete(hash)
  }

  /** Restores persisted sessions for rooms that were restored. */
  restore(sessions: StoredSession[], roomIds: ReadonlySet<string>): number {
    let n = 0
    for (const s of sessions) {
      if (!roomIds.has(s.roomId)) continue
      this.byHash.set(s.tokenHash, { ...s })
      n++
    }
    return n
  }

  countForRoom(roomId: string, role: SessionRole): number {
    const participants = new Set<string>()
    for (const s of this.byHash.values()) if (s.roomId === roomId && s.role === role) participants.add(s.participantId)
    return participants.size
  }

  get size(): number {
    return this.byHash.size
  }

  private revokeHash(hash: string): void {
    this.byHash.delete(hash)
    this.repository.deleteSession(hash).catch((err: unknown) => {
      this.logger.error({ err }, 'failed to delete session')
    })
  }
}
