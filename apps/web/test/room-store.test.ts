import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRoomStore, ACK_TIMEOUT_MS } from '../src/stores/room'
import { useSessionsStore } from '../src/stores/sessions'
import { useToastStore } from '../src/stores/toasts'
import { setLocale } from '../src/i18n'
import { FakeSocket, type AckResponder } from './fakeSocket'
import { privateState, publicState } from './fixtures'

const flush = () => new Promise((r) => setTimeout(r, 0))

function connectWith(respond: AckResponder) {
  const room = useRoomStore()
  const sock = new FakeSocket(respond)
  room.setSocketFactory(() => sock.asSocket())
  room.connect('q7f8k', 'token-abcdefghijklmnop', 'player', 'p1')
  return { room, sock }
}

describe('room store — snapshots', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    setLocale('et')
  })

  it('ignores public snapshots older than the one held', () => {
    const room = useRoomStore()
    expect(room.applyPublic(publicState({ version: 5, phase: 'LOBBY' }))).toBe(true)
    expect(room.applyPublic(publicState({ version: 4, phase: 'DJ_SELECTION' }))).toBe(false)
    expect(room.phase).toBe('LOBBY')
    expect(room.applyPublic(publicState({ version: 6, phase: 'DJ_SELECTION' }))).toBe(true)
    expect(room.phase).toBe('DJ_SELECTION')
  })

  it('accepts an older version from a different room (room recreated)', () => {
    const room = useRoomStore()
    room.applyPublic(publicState({ version: 9 }))
    expect(room.applyPublic(publicState({ version: 1, roomId: 'room-2' }))).toBe(true)
  })

  it('ignores private snapshots older than the one held', () => {
    const room = useRoomStore()
    room.applyPrivate(privateState({ version: 3, canBuzz: true }))
    expect(room.applyPrivate(privateState({ version: 2, canBuzz: false }))).toBe(false)
    expect(room.privateState?.canBuzz).toBe(true)
  })

  it('remembers the last reveal for "+N points" moments', () => {
    const room = useRoomStore()
    const base = publicState({ version: 2, phase: 'TRACK_REVEAL' })
    room.applyPublic({
      ...base,
      round: {
        number: 1,
        djId: 'p1',
        categoryIds: ['free'],
        criteria: [],
        trackSelected: true,
        autoSelected: false,
        clipDurationMs: 10_000,
        playback: { mode: 'manual', status: 'stopped', positionMs: 0, updatedAt: 0, isRealAudio: true, errorCode: null },
        buzzer: { open: false, windowId: null, eligiblePlayerIds: [], closesAt: null },
        activeBuzz: null,
        answeringPlayerId: null,
        attempts: [],
        reveal: {
          track: { title: 'X', artists: ['Y'], year: 2000, yearReliability: 'reliable', artworkUrl: null, attribution: null },
          clip: null,
          attempts: [],
          roundPoints: { p1: 15 },
          nextDjId: 'p1',
          votes: [],
          fact: null,
          endReason: 'all_resolved',
        },
      },
    })
    room.applyPublic(publicState({ version: 3, phase: 'DJ_SELECTION' }))
    expect(room.lastReveal?.reveal.roundPoints.p1).toBe(15)
  })
})

describe('room store — clock offset', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('estimates the offset from low-RTT samples', () => {
    const room = useRoomStore()
    room.addClockSample({ offset: 500, rtt: 20 })
    room.addClockSample({ offset: 520, rtt: 30 })
    room.addClockSample({ offset: 3000, rtt: 900 }) // noisy, high RTT: ignored by the best-half median
    room.addClockSample({ offset: 510, rtt: 25 })
    expect(room.clockSynced).toBe(true)
    expect(room.clockOffset).toBeGreaterThanOrEqual(500)
    expect(room.clockOffset).toBeLessThanOrEqual(520)
    expect(room.serverNow() - Date.now()).toBeGreaterThanOrEqual(499)
  })

  it('samples clock:ping after connecting and converts server timestamps', async () => {
    const offset = 7_000
    const { room } = connectWith((event, args) => {
      if (event === 'clock:ping') {
        const { clientSentAt } = args[0] as { clientSentAt: number }
        return { ok: true, data: { clientSentAt, serverNow: Date.now() + offset } }
      }
      if (event === 'room:sync') return { ok: true, data: { public: publicState(), private: privateState(), spectator: null } }
      return undefined
    })
    await vi.waitFor(() => expect(room.clockSamples.length).toBeGreaterThanOrEqual(3), { timeout: 2_000 })
    expect(Math.abs(room.clockOffset - offset)).toBeLessThan(50)
    expect(Math.abs(room.toClientTime(Date.now() + offset) - Date.now())).toBeLessThan(50)
    room.reset()
  })
})

describe('room store — connection + typed actions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    setLocale('et')
  })

  it('syncs after connect and applies the snapshot', async () => {
    const { room, sock } = connectWith((event) =>
      event === 'room:sync'
        ? { ok: true, data: { public: publicState({ version: 7 }), private: privateState({ version: 7 }), spectator: null } }
        : event === 'clock:ping'
          ? { ok: true, data: { clientSentAt: 0, serverNow: 0 } }
          : undefined,
    )
    expect(room.status).toBe('connected')
    await flush()
    expect(sock.emitted[0]?.event).toBe('room:sync')
    expect(room.publicState?.version).toBe(7)
    expect(room.hasSynced).toBe(true)
    room.reset()
  })

  it('maps ack errors to localized messages and toasts them', async () => {
    const { room } = connectWith((event) =>
      event === 'game:start' ? { ok: false, error: { code: 'NOT_HOST', message: 'dev detail' } } : undefined,
    )
    const res = await room.actions.startGame()
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.error.code).toBe('NOT_HOST')
    expect(res.error.userMessage).toBe('Seda saab teha ainult mängujuht.')
    expect(useToastStore().toasts.map((t) => t.message)).toContain('Seda saab teha ainult mängujuht.')
    room.reset()
  })

  it('does not toast expected buzz races (BUZZER_LOCKED)', async () => {
    const { room } = connectWith((event) => (event === 'buzz' ? { ok: false, error: { code: 'BUZZER_LOCKED' } } : undefined))
    room.applyPublic(
      publicState({
        version: 10,
        phase: 'LISTENING',
        round: {
          number: 1,
          djId: 'p2',
          categoryIds: ['free'],
          criteria: [],
          trackSelected: true,
          autoSelected: false,
          clipDurationMs: 10_000,
          playback: { mode: 'manual', status: 'playing', positionMs: 0, updatedAt: 0, isRealAudio: true, errorCode: null },
          buzzer: { open: true, windowId: 'w1', eligiblePlayerIds: ['p1'], closesAt: null },
          activeBuzz: null,
          answeringPlayerId: null,
          attempts: [],
          reveal: null,
        },
      }),
    )
    const res = await room.actions.buzz()
    expect(res.ok).toBe(false)
    expect(useToastStore().toasts).toHaveLength(0)
    room.reset()
  })

  it('sends buzzes with the current window id and a fresh buzz id', async () => {
    const { room, sock } = connectWith((event) => (event === 'buzz' ? { ok: true, data: { accepted: true, winnerId: 'p1' } } : undefined))
    room.applyPublic(
      publicState({
        version: 10,
        phase: 'LISTENING',
        round: {
          number: 1,
          djId: 'p2',
          categoryIds: ['free'],
          criteria: [],
          trackSelected: true,
          autoSelected: false,
          clipDurationMs: 10_000,
          playback: { mode: 'manual', status: 'playing', positionMs: 0, updatedAt: 0, isRealAudio: true, errorCode: null },
          buzzer: { open: true, windowId: 'w-42', eligiblePlayerIds: ['p1'], closesAt: null },
          activeBuzz: null,
          answeringPlayerId: null,
          attempts: [],
          reveal: null,
        },
      }),
    )
    const res = await room.actions.buzz()
    expect(res).toEqual({ ok: true, data: { accepted: true, winnerId: 'p1' } })
    const sent = sock.emitted.find((e) => e.event === 'buzz')?.args[0] as { windowId: string; buzzId: string }
    expect(sent.windowId).toBe('w-42')
    expect(sent.buzzId.length).toBeGreaterThan(8)
    room.reset()
  })

  it('times out when the server never acks', async () => {
    vi.useFakeTimers()
    try {
      const { room } = connectWith(() => undefined)
      const pending = room.actions.pause()
      await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 10)
      const res = await pending
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error.code).toBe('TIMEOUT')
      room.reset()
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails fast with NOT_CONNECTED without a socket', async () => {
    const room = useRoomStore()
    const res = await room.actions.kick('p2')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.code).toBe('NOT_CONNECTED')
  })

  it('drops the stored session when the server rejects the token', () => {
    const sessions = useSessionsStore()
    sessions.save({ roomId: 'r', code: 'Q7F8K', role: 'player', participantId: 'p1', token: 'token-abcdefghijklmnop' })
    const { room, sock } = connectWith(() => undefined)
    sock.active = false
    sock.fire('connect_error', new Error('UNAUTHORIZED'))
    expect(room.status).toBe('unauthorized')
    expect(sessions.get('Q7F8K')).toBeNull()
  })

  it('handles session:ended and session:replaced', () => {
    const sessions = useSessionsStore()
    sessions.save({ roomId: 'r', code: 'Q7F8K', role: 'player', participantId: 'p1', token: 'token-abcdefghijklmnop' })
    const first = connectWith(() => undefined)
    first.sock.fire('session:replaced')
    expect(first.room.status).toBe('replaced')
    expect(sessions.get('Q7F8K')).not.toBeNull()

    const second = connectWith(() => undefined)
    second.sock.fire('session:ended', { reason: 'kicked' })
    expect(second.room.status).toBe('ended')
    expect(second.room.endedReason).toBe('kicked')
    expect(sessions.get('Q7F8K')).toBeNull()
  })

  it('applies pushed snapshots and queues game events', () => {
    const { room, sock } = connectWith(() => undefined)
    const seen: string[] = []
    room.onGameEvent((e) => seen.push(e.type))
    sock.fire('state:public', publicState({ version: 3, phase: 'DJ_SELECTION' }))
    sock.fire('state:public', publicState({ version: 2, phase: 'LOBBY' }))
    sock.fire('game:event', { type: 'game_started', gameNumber: 1 })
    expect(room.phase).toBe('DJ_SELECTION')
    expect(room.events.map((e) => e.event.type)).toEqual(['game_started'])
    expect(seen).toEqual(['game_started'])
    room.reset()
  })
})
