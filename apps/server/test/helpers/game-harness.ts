import { createRoomEngine } from '@firstbeat/game-engine'
import type { RoomSettingsPatch, SessionResponse, TimingConfig } from '@firstbeat/shared'
import { DEFAULT_ROOM_SETTINGS, createSeededRng, resolveTiming } from '@firstbeat/shared'
import type { ServerDeps } from '../../src/app'
import { InMemoryRoomRepository } from '../../src/persistence/in-memory-repository'
import { createFakeProviders } from './fake-providers'
import { ManualClock } from './manual-clock'
import { TestClient, createRoom, joinRoom, spectate, startTestServer, testConfig, type TestServer } from './test-server'

/** True once `@firstbeat/game-engine` is implemented (the placeholder throws NOT_IMPLEMENTED). */
export function isEngineImplemented(): boolean {
  try {
    createRoomEngine({
      roomId: '00000000-0000-4000-8000-000000000000',
      code: 'ABCDE',
      hostPlayer: { id: 'h', name: 'H', avatar: { emoji: '🎧', hue: 1 } },
      settings: DEFAULT_ROOM_SETTINGS,
      rng: createSeededRng(1),
      newId: (() => {
        let n = 0
        return () => `id${++n}`
      })(),
      now: 0,
    })
    return true
  } catch (err) {
    if (String(err).includes('NOT_IMPLEMENTED')) return false
    throw err
  }
}

/** Settings used by gameplay tests unless overridden. */
export const GAME_SETTINGS: RoomSettingsPatch = {
  rounds: 2,
  playbackMode: 'demo',
  validationMode: 'automatic',
  categoryIds: ['free'],
  clipDurationSec: 10,
  answerTimeSec: 15,
  trackSelectionTimeSec: 30,
  stealingEnabled: true,
  rebuzzAfterWrong: false,
  wrongAnswerPenalty: 0,
  speedBonus: { enabled: false },
  randomClipStart: false,
  djRotation: 'round_robin',
  criteria: { title: { enabled: true, points: 10 }, artist: { enabled: true, points: 5 }, year: { enabled: false } },
}

export interface GameHarness {
  ts: TestServer
  clock: ManualClock
  timing: TimingConfig
  repository: InMemoryRoomRepository
  host: TestClient
  players: TestClient[]
  sessions: SessionResponse[]
  /** Every client including the host. */
  all: TestClient[]
  byId(id: string): TestClient
  close(): Promise<void>
}

export async function setupGame(options: {
  playerCount: number
  settings?: RoomSettingsPatch
  deps?: ServerDeps
  realProviders?: boolean
  hostAutoPlayback?: boolean
}): Promise<GameHarness> {
  const clock = new ManualClock()
  const repository = new InMemoryRoomRepository()
  const ts = await startTestServer(
    {
      clock,
      repository,
      ...(options.realProviders ? {} : { providers: createFakeProviders() }),
      ...options.deps,
    },
    testConfig(),
  )
  const hostSession = await createRoom(ts.url, 'Host', { ...GAME_SETTINGS, ...options.settings })
  const sessions = [hostSession]
  for (let i = 1; i < options.playerCount; i++) sessions.push(await joinRoom(ts.url, hostSession.code, `Player${i}`))
  const all = await Promise.all(sessions.map((s) => TestClient.connect(ts.url, s)))
  const host = all[0]!
  if (options.hostAutoPlayback !== false) host.autoPlayback()
  await host.waitForState((s) => s.players.length === options.playerCount && s.players.every((p) => p.connected), 'all connected')
  return {
    ts,
    clock,
    timing: resolveTiming(),
    repository,
    host,
    players: all.slice(1),
    sessions,
    all,
    byId: (id) => {
      const c = all.find((x) => x.id === id)
      if (!c) throw new Error(`no client ${id}`)
      return c
    },
    close: async () => {
      for (const c of all) c.close()
      await ts.close()
    },
  }
}

export async function connectSpectator(h: GameHarness): Promise<TestClient> {
  const s = await spectate(h.ts.url, h.host.session.code)
  const c = await TestClient.connect(h.ts.url, s)
  h.all.push(c)
  return c
}
