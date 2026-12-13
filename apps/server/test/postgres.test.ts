/**
 * PostgresRoomRepository against a real database. Runs only when DATABASE_URL is set
 * (e.g. `docker compose up -d postgres` and
 * DATABASE_URL=postgres://firstbeat:firstbeat_local_only@127.0.0.1:5432/firstbeat).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import type { GameResults } from '@firstbeat/shared'
import { PostgresRoomRepository } from '../src/persistence/postgres-repository'

const DATABASE_URL = process.env['DATABASE_URL']

describe.skipIf(!DATABASE_URL)('PostgresRoomRepository', () => {
  const repo = new PostgresRoomRepository({ connectionString: DATABASE_URL ?? '' })
  const roomId = randomUUID()

  afterAll(async () => {
    await repo.deleteRoom(roomId).catch(() => undefined)
    await repo.close()
  })

  it('applies migrations idempotently', async () => {
    await repo.init()
    expect(await repo.migrate()).toEqual([])
  })

  it('stores and loads rooms, sessions and results', async () => {
    const code = `T${randomUUID().slice(0, 4).toUpperCase()}`
    await repo.saveRoom({ id: roomId, code, snapshot: { schemaVersion: 1, data: { hello: 'world' } }, updatedAt: Date.now() })
    await repo.saveRoom({ id: roomId, code, snapshot: { schemaVersion: 1, data: { hello: 'again' } }, updatedAt: Date.now() })
    const rooms = await repo.loadRooms()
    expect(rooms.find((r) => r.id === roomId)?.snapshot).toEqual({ schemaVersion: 1, data: { hello: 'again' } })

    const tokenHash = 'f'.repeat(64)
    await repo.saveSession({ tokenHash, roomId, participantId: 'p1', role: 'player' })
    expect((await repo.loadSessions()).find((s) => s.tokenHash === tokenHash)).toEqual({
      tokenHash,
      roomId,
      participantId: 'p1',
      role: 'player',
    })
    await repo.deleteSession(tokenHash)
    expect((await repo.loadSessions()).some((s) => s.tokenHash === tokenHash)).toBe(false)

    const results: GameResults = {
      gameNumber: 1,
      finishedAt: Date.now(),
      roundsPlayed: 1,
      ranking: [],
      stats: [],
      highlights: { fastestCorrect: null, mostCorrect: null, longestStreak: null, bestAccuracy: null },
    }
    await repo.saveGameResult(roomId, results)
    expect(await repo.countGameResults(roomId)).toBe(1)

    await repo.saveSession({ tokenHash, roomId, participantId: 'p1', role: 'player' })
    await repo.deleteRoom(roomId)
    expect((await repo.loadRooms()).some((r) => r.id === roomId)).toBe(false)
    expect((await repo.loadSessions()).some((s) => s.roomId === roomId)).toBe(false)
  })
})
