import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import type { GameResults } from '@firstbeat/shared'
import type { EngineSnapshot } from '@firstbeat/game-engine'
import type { RoomRepository, SessionRole, StoredRoom, StoredSession } from './repository'

/** Arbitrary constant used to serialize migrations across concurrently booting instances. */
const MIGRATION_LOCK_ID = 74_221_901

/**
 * Locates `apps/server/migrations` both from source (src/persistence/*.ts, run by tsx/vitest)
 * and from the production bundle (dist/index.js).
 */
export function resolveMigrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [resolve(here, '../migrations'), resolve(here, '../../migrations')]
  for (const dir of candidates) if (existsSync(dir)) return dir
  throw new Error(`migrations directory not found (looked in ${candidates.join(', ')})`)
}

export interface PostgresRepositoryOptions {
  connectionString: string
  migrationsDir?: string
  /** Max pool size. */
  max?: number
}

interface RoomRow {
  id: string
  code: string
  snapshot: EngineSnapshot
  updated_at: Date
}

interface SessionRow {
  token_hash: string
  room_id: string
  participant_id: string
  role: SessionRole
}

export class PostgresRoomRepository implements RoomRepository {
  readonly kind = 'postgres' as const
  private readonly pool: pg.Pool
  private readonly migrationsDir: string

  constructor(options: PostgresRepositoryOptions) {
    this.pool = new pg.Pool({ connectionString: options.connectionString, max: options.max ?? 10 })
    this.migrationsDir = options.migrationsDir ?? resolveMigrationsDir()
  }

  async init(): Promise<void> {
    await this.migrate()
  }

  /** Applies every not-yet-applied `*.sql` file in lexical order, each in its own transaction. */
  async migrate(): Promise<string[]> {
    const files = (await readdir(this.migrationsDir)).filter((f) => f.endsWith('.sql')).sort()
    const client = await this.pool.connect()
    const applied: string[] = []
    try {
      await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID])
      await client.query(
        'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
      )
      const done = new Set(
        (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
      )
      for (const file of files) {
        if (done.has(file)) continue
        const sql = await readFile(join(this.migrationsDir, file), 'utf8')
        await client.query('BEGIN')
        try {
          await client.query(sql)
          await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
          await client.query('COMMIT')
          applied.push(file)
        } catch (err) {
          await client.query('ROLLBACK')
          throw err
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined)
      client.release()
    }
    return applied
  }

  async saveRoom(room: StoredRoom): Promise<void> {
    await this.pool.query(
      `INSERT INTO rooms (id, code, snapshot, updated_at) VALUES ($1, $2, $3, to_timestamp($4 / 1000.0))
       ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, snapshot = EXCLUDED.snapshot, updated_at = EXCLUDED.updated_at`,
      [room.id, room.code, JSON.stringify(room.snapshot), room.updatedAt],
    )
  }

  async deleteRoom(roomId: string): Promise<void> {
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('DELETE FROM sessions WHERE room_id = $1', [roomId])
      await client.query('DELETE FROM rooms WHERE id = $1', [roomId])
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw err
    } finally {
      client.release()
    }
  }

  async loadRooms(): Promise<StoredRoom[]> {
    const { rows } = await this.pool.query<RoomRow>('SELECT id, code, snapshot, updated_at FROM rooms')
    return rows.map((r) => ({ id: r.id, code: r.code, snapshot: r.snapshot, updatedAt: r.updated_at.getTime() }))
  }

  async saveSession(session: StoredSession): Promise<void> {
    await this.pool.query(
      `INSERT INTO sessions (token_hash, room_id, participant_id, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (token_hash) DO NOTHING`,
      [session.tokenHash, session.roomId, session.participantId, session.role],
    )
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash])
  }

  async loadSessions(): Promise<StoredSession[]> {
    const { rows } = await this.pool.query<SessionRow>(
      'SELECT token_hash, room_id, participant_id, role FROM sessions',
    )
    return rows.map((r) => ({
      tokenHash: r.token_hash,
      roomId: r.room_id,
      participantId: r.participant_id,
      role: r.role,
    }))
  }

  async saveGameResult(roomId: string, results: GameResults): Promise<void> {
    await this.pool.query('INSERT INTO game_results (room_id, game_number, results) VALUES ($1, $2, $3)', [
      roomId,
      results.gameNumber,
      JSON.stringify(results),
    ])
  }

  /** Test helper: row count of game results for a room. */
  async countGameResults(roomId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      'SELECT count(*)::text AS n FROM game_results WHERE room_id = $1',
      [roomId],
    )
    return Number(rows[0]?.n ?? 0)
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
