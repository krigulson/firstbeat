import type { CreateRoomEngine, RestoreRoomEngine } from '@firstbeat/game-engine'
import type { ServerToClientEvents } from '@firstbeat/shared'
import type { SessionRole } from '../persistence/repository'

export type ServerEventName = keyof ServerToClientEvents
export type ServerEventArgs<E extends ServerEventName> = Parameters<ServerToClientEvents[E]>

/** Typed emitter for one connection or a whole room. */
export interface ServerEmitter {
  emit<E extends ServerEventName>(event: E, ...args: ServerEventArgs<E>): void
}

/** One authenticated live connection of a participant (player or spectator). */
export interface ParticipantConnection extends ServerEmitter {
  readonly connectionId: string
  readonly participantId: string
  readonly role: SessionRole
  disconnect(): void
}

/** Broadcast channel for a room (Socket.IO room `room:<roomId>`). */
export type RoomTransport = ServerEmitter

export interface EngineFactory {
  create: CreateRoomEngine
  restore: RestoreRoomEngine
}
