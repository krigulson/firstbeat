import type { GameResults } from '@firstbeat/shared'
import type { RoomRepository, StoredRoom, StoredSession } from './repository'

/**
 * Default repository (development and tests). Keeps data for the lifetime of the process,
 * which also lets tests simulate a restart by handing the same instance to a new server.
 */
export class InMemoryRoomRepository implements RoomRepository {
  readonly kind = 'memory' as const
  private readonly rooms = new Map<string, StoredRoom>()
  private readonly sessions = new Map<string, StoredSession>()
  readonly gameResults: Array<{ roomId: string; results: GameResults }> = []

  async init(): Promise<void> {}

  async saveRoom(room: StoredRoom): Promise<void> {
    this.rooms.set(room.id, structuredClone(room))
  }

  async deleteRoom(roomId: string): Promise<void> {
    this.rooms.delete(roomId)
    for (const [hash, s] of this.sessions) if (s.roomId === roomId) this.sessions.delete(hash)
  }

  async loadRooms(): Promise<StoredRoom[]> {
    return [...this.rooms.values()].map((r) => structuredClone(r))
  }

  async saveSession(session: StoredSession): Promise<void> {
    this.sessions.set(session.tokenHash, { ...session })
  }

  async deleteSession(tokenHash: string): Promise<void> {
    this.sessions.delete(tokenHash)
  }

  async loadSessions(): Promise<StoredSession[]> {
    return [...this.sessions.values()].map((s) => ({ ...s }))
  }

  async saveGameResult(roomId: string, results: GameResults): Promise<void> {
    this.gameResults.push({ roomId, results: structuredClone(results) })
    // Bounded: this repository is for development; keep the most recent results only.
    if (this.gameResults.length > 1000) this.gameResults.splice(0, this.gameResults.length - 1000)
  }

  async close(): Promise<void> {}
}
