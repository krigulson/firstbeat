import type { GameResults } from '@firstbeat/shared'
import type { EngineSnapshot } from '@firstbeat/game-engine'

export type SessionRole = 'player' | 'spectator'

export interface SessionRecord {
  roomId: string
  participantId: string
  role: SessionRole
}

export interface StoredRoom {
  id: string
  code: string
  snapshot: EngineSnapshot
  updatedAt: number
}

export interface StoredSession extends SessionRecord {
  tokenHash: string
}

/**
 * Durable storage for room snapshots, session token hashes and finished game results.
 * Implementations must never store raw tokens.
 */
export interface RoomRepository {
  readonly kind: 'memory' | 'postgres'
  /** Prepare storage (e.g. apply migrations). */
  init(): Promise<void>
  saveRoom(room: StoredRoom): Promise<void>
  deleteRoom(roomId: string): Promise<void>
  loadRooms(): Promise<StoredRoom[]>
  saveSession(session: StoredSession): Promise<void>
  deleteSession(tokenHash: string): Promise<void>
  loadSessions(): Promise<StoredSession[]>
  saveGameResult(roomId: string, results: GameResults): Promise<void>
  close(): Promise<void>
}
