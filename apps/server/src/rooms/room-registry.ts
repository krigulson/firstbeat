import { randomUUID } from 'node:crypto'
import type { Logger } from 'pino'
import type { RoomEngine } from '@firstbeat/game-engine'
import type { AvatarSpec, RoomSettings, TimingConfig } from '@firstbeat/shared'
import { createSeededRng } from '@firstbeat/shared'
import type { CatalogService } from '../catalog/catalog-service'
import type { Clock } from '../clock'
import { AppError } from '../errors'
import type { RoomRepository } from '../persistence/repository'
import type { ProviderRegistry } from '../providers/provider-registry'
import { generateRoomCode, generateShortId, randomSeed } from '../security/tokens'
import type { SessionStore } from '../sessions/session-store'
import { RoomRuntime } from './room-runtime'
import type { EngineFactory, RoomTransport } from './types'

export interface RoomRegistryOptions {
  engineFactory: EngineFactory
  clock: Clock
  logger: Logger
  catalog: CatalogService
  providers: ProviderRegistry
  repository: RoomRepository
  sessions: SessionStore
  transportFor: (roomId: string) => RoomTransport
  /** Timing overrides passed to every engine (FIRSTBEAT_FAST_TIMERS / tests). */
  timing: Partial<TimingConfig> | undefined
  maxRooms: number
  /** Concurrently open rooms per creator key (client IP / IPv6 /64). */
  maxRoomsPerCreator: number
  emptyRoomTtlMs: number
  /** Rooms that never had a socket attached are closed after this long. */
  unclaimedRoomTtlMs: number
  persistDebounceMs: number
}

/** Owns every live RoomRuntime, room codes, room GC and restart recovery. */
export class RoomRegistry {
  private readonly rooms = new Map<string, RoomRuntime>()
  private readonly byCode = new Map<string, string>()
  /** roomId → key of the client that created it (only rooms created in this process). */
  private readonly creators = new Map<string, string>()

  constructor(private readonly options: RoomRegistryOptions) {}

  get size(): number {
    return this.rooms.size
  }

  get(roomId: string): RoomRuntime | null {
    const room = this.rooms.get(roomId)
    return room && !room.isClosed ? room : null
  }

  getByCode(code: string): RoomRuntime | null {
    const id = this.byCode.get(code)
    return id ? this.get(id) : null
  }

  all(): RoomRuntime[] {
    return [...this.rooms.values()]
  }

  /**
   * Creates a room. `creatorKey` identifies the requesting client (IP, IPv6 /64): one client may
   * only keep `maxRoomsPerCreator` rooms open at a time, so a single address cannot exhaust the
   * global room capacity.
   */
  createRoom(
    host: { name: string; avatar: AvatarSpec },
    settings: RoomSettings,
    creatorKey: string,
  ): { room: RoomRuntime; hostId: string } {
    if (this.openRoomsCreatedBy(creatorKey) >= this.options.maxRoomsPerCreator) {
      this.sweep(this.options.clock.now())
      if (this.openRoomsCreatedBy(creatorKey) >= this.options.maxRoomsPerCreator) {
        throw new AppError('RATE_LIMITED', 'too many open rooms from this network')
      }
    }
    if (this.rooms.size >= this.options.maxRooms) {
      this.sweep(this.options.clock.now())
      if (this.rooms.size >= this.options.maxRooms) {
        throw new AppError('RATE_LIMITED', 'server is at room capacity')
      }
    }
    const roomId = randomUUID()
    const code = this.allocateCode()
    const hostId = randomUUID()
    const engine = this.options.engineFactory.create({
      roomId,
      code,
      hostPlayer: { id: hostId, name: host.name, avatar: host.avatar },
      settings,
      rng: createSeededRng(randomSeed()),
      newId: generateShortId,
      now: this.options.clock.now(),
      ...(this.options.timing ? { timing: this.options.timing } : {}),
    })
    const room = this.register(engine)
    this.creators.set(roomId, creatorKey)
    room.markOfflineUntilConnected(hostId)
    this.options.logger.info({ roomId, roomCount: this.rooms.size }, 'room created')
    return { room, hostId }
  }

  /** Restores persisted rooms after a restart (each enters RECOVERING until the host resumes). */
  async restore(): Promise<number> {
    const { repository, logger, sessions } = this.options
    const stored = await repository.loadRooms()
    const restored = new Set<string>()
    for (const record of stored) {
      let room: RoomRuntime | null = null
      try {
        const engine = this.options.engineFactory.restore(record.snapshot, {
          rng: createSeededRng(randomSeed()),
          newId: generateShortId,
          now: this.options.clock.now(),
          ...(this.options.timing ? { timing: this.options.timing } : {}),
        })
        if (this.byCode.has(engine.code)) throw new Error('duplicate room code')
        room = this.register(engine)
        room.markClaimed()
        room.recoverAfterRestart()
        restored.add(room.roomId)
      } catch (err) {
        logger.error({ err, roomId: record.id }, 'failed to restore room; discarding it')
        // e.g. the engine refused RECOVER_AFTER_RESTART (an aborted room): never keep it half-alive.
        room?.close()
        await repository.deleteRoom(record.id).catch(() => undefined)
      }
    }
    const restoredSessions = sessions.restore(await repository.loadSessions(), restored)
    // Spectator devices start their idle timer at the restore (they may simply reconnect).
    for (const s of restoredSessions) if (s.role === 'spectator') this.get(s.roomId)?.noteSpectatorSeen(s.participantId)
    logger.info({ rooms: restored.size, sessions: restoredSessions.length }, 'restored persisted rooms')
    return restored.size
  }

  /**
   * Closes rooms that have had no live connection for longer than the TTL (a much shorter TTL for
   * rooms nobody ever connected to) and expires stale spectator sessions.
   */
  sweep(now: number): number {
    let closed = 0
    for (const room of [...this.rooms.values()]) {
      const emptySince = room.emptySince
      if (room.isClosed) {
        this.unregister(room.roomId)
        continue
      }
      const unclaimed = !room.isClaimed && now - room.createdAt >= this.options.unclaimedRoomTtlMs
      if (unclaimed || (emptySince != null && now - emptySince >= this.options.emptyRoomTtlMs)) {
        room.close()
        closed++
        continue
      }
      try {
        room.sweepSpectators(now)
      } catch (err) {
        this.options.logger.error({ err, roomId: room.roomId }, 'spectator sweep failed')
      }
    }
    return closed
  }

  async flushAll(): Promise<void> {
    await Promise.all(this.all().map((room) => room.flushIfDirty()))
  }

  /** Persists every room (used on graceful shutdown so rooms survive a restart). */
  async persistAll(): Promise<void> {
    await Promise.all(this.all().map((room) => room.persistNow()))
  }

  private register(engine: RoomEngine): RoomRuntime {
    const room = new RoomRuntime(engine, {
      clock: this.options.clock,
      logger: this.options.logger,
      catalog: this.options.catalog,
      providers: this.options.providers,
      repository: this.options.repository,
      sessions: this.options.sessions,
      transport: this.options.transportFor(engine.roomId),
      onClosed: (roomId) => this.unregister(roomId),
      persistDebounceMs: this.options.persistDebounceMs,
    })
    this.rooms.set(room.roomId, room)
    this.byCode.set(room.code, room.roomId)
    return room
  }

  private openRoomsCreatedBy(creatorKey: string): number {
    let n = 0
    for (const [roomId, key] of this.creators) if (key === creatorKey && this.get(roomId)) n++
    return n
  }

  private unregister(roomId: string): void {
    this.creators.delete(roomId)
    const room = this.rooms.get(roomId)
    if (!room) return
    this.rooms.delete(roomId)
    if (this.byCode.get(room.code) === roomId) this.byCode.delete(room.code)
  }

  private allocateCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      const code = generateRoomCode()
      if (!this.byCode.has(code)) return code
    }
    throw new AppError('INTERNAL', 'could not allocate a room code')
  }
}
