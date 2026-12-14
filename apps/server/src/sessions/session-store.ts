import type { Logger } from 'pino'
import type { RoomRepository, SessionRecord, SessionRole, StoredSession } from '../persistence/repository'
import { generateSessionToken, hashToken } from '../security/tokens'

export interface Session extends SessionRecord {
  readonly tokenHash: string
  /** Server time the session was issued (restored sessions: the restore time). Memory only. */
  readonly issuedAt: number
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
    private readonly now: () => number = Date.now,
  ) {}

  /** Creates a session and persists its hash. Returns the raw bearer token. */
  async issue(roomId: string, participantId: string, role: SessionRole): Promise<{ token: string; session: Session }> {
    const token = generateSessionToken()
    const tokenHash = hashToken(token)
    const session: Session = { tokenHash, roomId, participantId, role, issuedAt: this.now() }
    this.byHash.set(tokenHash, session)
    await this.repository.saveSession({ tokenHash, roomId, participantId, role })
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

  /** Restores persisted sessions for rooms that were restored. Returns the restored sessions. */
  restore(sessions: StoredSession[], roomIds: ReadonlySet<string>): Session[] {
    const restored: Session[] = []
    const issuedAt = this.now()
    for (const s of sessions) {
      if (!roomIds.has(s.roomId)) continue
      const session: Session = {
        tokenHash: s.tokenHash,
        roomId: s.roomId,
        participantId: s.participantId,
        role: s.role,
        issuedAt,
      }
      this.byHash.set(s.tokenHash, session)
      restored.push(session)
    }
    return restored
  }

  /** Live sessions of a room (optionally of one role). */
  sessionsForRoom(roomId: string, role?: SessionRole): Session[] {
    const out: Session[] = []
    for (const s of this.byHash.values()) if (s.roomId === roomId && (role === undefined || s.role === role)) out.push(s)
    return out
  }

  /** Token hashes of every live session of one participant (e.g. to ban them after a kick). */
  tokenHashesFor(roomId: string, participantId: string): string[] {
    return this.sessionsForRoom(roomId)
      .filter((s) => s.participantId === participantId)
      .map((s) => s.tokenHash)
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
