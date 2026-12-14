import { describe, expect, it } from 'vitest'
import { RATE_LIMITS, createSeededRng, shuffle } from '@firstbeat/shared'
import {
  DEFAULT_BUZZER_CONFIG,
  LEDGER_LIMIT_PER_PLAYER,
  WINDOW_HISTORY_LIMIT,
  canPlayerBuzz,
  closeExpiredWindow,
  closeWindow,
  createBuzzerState,
  evaluatePress,
  findOutcome,
  isWindowOpen,
  openWindow,
  pressBuzzer,
  type BuzzerState,
} from '../src'

const PLAYERS = ['p1', 'p2', 'p3', 'p4']

function openState(eligible: string[] = PLAYERS, opensAt = 1_000, closesAt = 11_000, id = 'w1'): BuzzerState {
  return openWindow(createBuzzerState(), { id, eligiblePlayerIds: eligible, opensAt, closesAt })
}

describe('buzz windows', () => {
  it('opens a window and reports openness by time range', () => {
    const s = openState()
    expect(isWindowOpen(s, 999)).toBe(false)
    expect(isWindowOpen(s, 1_000)).toBe(true)
    expect(isWindowOpen(s, 10_999)).toBe(true)
    expect(isWindowOpen(s, 11_000)).toBe(false)
    expect(canPlayerBuzz(s, 'p1', 5_000)).toBe(true)
    expect(canPlayerBuzz(s, 'dj', 5_000)).toBe(false)
  })

  it('rejects invalid window specs', () => {
    const base = createBuzzerState()
    expect(() => openWindow(base, { id: '', eligiblePlayerIds: [], opensAt: 0, closesAt: 1 })).toThrow()
    expect(() => openWindow(base, { id: 'w', eligiblePlayerIds: [], opensAt: 5, closesAt: 5 })).toThrow()
    const s = openWindow(base, { id: 'w', eligiblePlayerIds: [], opensAt: 0, closesAt: 1 })
    expect(() => openWindow(s, { id: 'w', eligiblePlayerIds: [], opensAt: 2, closesAt: 3 })).toThrow(/reused/)
  })

  it('does not mutate the input state', () => {
    const s = openState()
    const frozen = JSON.stringify(s)
    pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: 'b1' }, 2_000)
    closeWindow(s, 3_000)
    expect(JSON.stringify(s)).toBe(frozen)
  })

  it('closes a window explicitly and on expiry', () => {
    const s = openState()
    expect(closeExpiredWindow(s, 10_999)).toBe(s)
    const expired = closeExpiredWindow(s, 20_000)
    expect(expired.window?.status).toBe('closed')
    expect(expired.window?.closedAt).toBe(11_000)
    const closed = closeWindow(s, 4_000)
    expect(closed.window?.status).toBe('closed')
    expect(closeWindow(closed, 5_000)).toBe(closed)
  })
})

describe('pressBuzzer arbitration', () => {
  it('accepts the first eligible press and locks the window', () => {
    const s0 = openState()
    const r1 = pressBuzzer(s0, { playerId: 'p2', windowId: 'w1', buzzId: 'a' }, 1_250)
    expect(r1.outcome).toEqual({ accepted: true, windowId: 'w1', winnerId: 'p2', acceptedAt: 1_250, reactionMs: 250 })
    expect(r1.state.window?.status).toBe('locked')
    expect(r1.state.window?.winner).toEqual({ playerId: 'p2', buzzId: 'a', acceptedAt: 1_250, reactionMs: 250 })

    const r2 = pressBuzzer(r1.state, { playerId: 'p1', windowId: 'w1', buzzId: 'b' }, 1_250)
    expect(r2.outcome).toEqual({ accepted: false, windowId: 'w1', reason: 'LOCKED', winnerId: 'p2' })
    expect(r2.state.window?.winner?.playerId).toBe('p2')
  })

  it('rejects presses without a window, for stale windows, too early, too late and after close', () => {
    const none = pressBuzzer(createBuzzerState(), { playerId: 'p1', windowId: 'w1', buzzId: 'x' }, 0)
    expect(none.outcome).toMatchObject({ accepted: false, reason: 'NO_WINDOW', winnerId: null })

    const s = openState()
    expect(pressBuzzer(s, { playerId: 'p1', windowId: 'old', buzzId: 'a' }, 2_000).outcome).toMatchObject({
      reason: 'STALE_WINDOW',
    })
    expect(pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: 'b' }, 999).outcome).toMatchObject({
      reason: 'TOO_EARLY',
    })
    expect(pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: 'c' }, 11_000).outcome).toMatchObject({
      reason: 'TOO_LATE',
    })
    const closed = closeWindow(s, 5_000)
    expect(pressBuzzer(closed, { playerId: 'p1', windowId: 'w1', buzzId: 'd' }, 6_000).outcome).toMatchObject({
      reason: 'CLOSED',
    })
  })

  it('rejects ineligible players without locking the window', () => {
    const s = openState(['p1', 'p2'])
    const r = pressBuzzer(s, { playerId: 'dj', windowId: 'w1', buzzId: 'a' }, 2_000)
    expect(r.outcome).toMatchObject({ accepted: false, reason: 'NOT_ELIGIBLE' })
    expect(r.state.window?.status).toBe('open')
    const ok = pressBuzzer(r.state, { playerId: 'p1', windowId: 'w1', buzzId: 'b' }, 2_001)
    expect(ok.outcome.accepted).toBe(true)
  })

  it('is idempotent per (player, buzzId): duplicates return the first outcome and change nothing', () => {
    const s0 = openState()
    const win = pressBuzzer(s0, { playerId: 'p1', windowId: 'w1', buzzId: 'same' }, 1_500)
    const again = pressBuzzer(win.state, { playerId: 'p1', windowId: 'w1', buzzId: 'same' }, 9_000)
    expect(again.duplicate).toBe(true)
    expect(again.outcome).toEqual(win.outcome)
    expect(again.state).toBe(win.state)

    const lost = pressBuzzer(win.state, { playerId: 'p2', windowId: 'w1', buzzId: 'z' }, 1_600)
    const lostAgain = pressBuzzer(lost.state, { playerId: 'p2', windowId: 'w1', buzzId: 'z' }, 1_700)
    expect(lostAgain.duplicate).toBe(true)
    expect(lostAgain.outcome).toEqual({ accepted: false, windowId: 'w1', reason: 'LOCKED', winnerId: 'p1' })
    expect(findOutcome(lost.state, 'p2', 'z')).toEqual(lostAgain.outcome)

    // The same buzzId from a different player is a different press.
    const other = pressBuzzer(win.state, { playerId: 'p3', windowId: 'w1', buzzId: 'same' }, 1_600)
    expect(other.duplicate).toBe(false)
    expect(other.outcome).toMatchObject({ reason: 'LOCKED', winnerId: 'p1' })
  })

  it('rate-limits more than RATE_LIMITS.buzzPerSecond presses per rolling second', () => {
    expect(DEFAULT_BUZZER_CONFIG.maxPresses).toBe(RATE_LIMITS.buzzPerSecond)
    // Window not yet open: every press is TOO_EARLY but still counts towards the limit.
    let s = openState(PLAYERS, 100_000, 200_000)
    for (let i = 0; i < RATE_LIMITS.buzzPerSecond; i++) {
      const r = pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: `b${i}` }, 1_000 + i * 10)
      expect(r.outcome).toMatchObject({ reason: 'TOO_EARLY' })
      s = r.state
    }
    const limited = pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: 'spam' }, 1_100)
    expect(limited.outcome).toMatchObject({ accepted: false, reason: 'RATE_LIMITED' })
    expect(limited.state).toBe(s)
    // Rate-limited presses are not stored: the same buzzId can be processed later.
    expect(findOutcome(limited.state, 'p1', 'spam')).toBeNull()
    // Other players are unaffected.
    expect(pressBuzzer(s, { playerId: 'p2', windowId: 'w1', buzzId: 'q' }, 1_100).outcome).toMatchObject({
      reason: 'TOO_EARLY',
    })
    // The rolling second has passed for the first press (t=1000) at t=2000.
    const later = pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: 'spam' }, 2_000)
    expect(later.outcome).toMatchObject({ reason: 'TOO_EARLY' })
  })

  it('rate limiting applies before arbitration (a limited press cannot win)', () => {
    let s = openState(PLAYERS, 0, 100_000)
    // Exhaust p1's budget with stale-window presses.
    for (let i = 0; i < RATE_LIMITS.buzzPerSecond; i++) {
      s = pressBuzzer(s, { playerId: 'p1', windowId: 'old', buzzId: `s${i}` }, 500).state
    }
    const limited = pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: 'real' }, 600)
    expect(limited.outcome).toMatchObject({ reason: 'RATE_LIMITED' })
    expect(limited.state.window?.status).toBe('open')
    const p2 = pressBuzzer(limited.state, { playerId: 'p2', windowId: 'w1', buzzId: 'x' }, 600)
    expect(p2.outcome.accepted).toBe(true)
  })

  it('reopens for a steal window with a new eligible set; old windows become stale', () => {
    const first = pressBuzzer(openState(), { playerId: 'p1', windowId: 'w1', buzzId: 'a' }, 2_000)
    const steal = openWindow(first.state, {
      id: 'w2',
      eligiblePlayerIds: ['p2', 'p3'],
      opensAt: 20_000,
      closesAt: 28_000,
    })
    expect(steal.window?.status).toBe('open')
    expect(steal.windowIds).toEqual(['w1', 'w2'])
    expect(pressBuzzer(steal, { playerId: 'p2', windowId: 'w1', buzzId: 'old' }, 21_000).outcome).toMatchObject({
      reason: 'STALE_WINDOW',
    })
    expect(pressBuzzer(steal, { playerId: 'p1', windowId: 'w2', buzzId: 'b' }, 21_000).outcome).toMatchObject({
      reason: 'NOT_ELIGIBLE',
    })
    const won = pressBuzzer(steal, { playerId: 'p3', windowId: 'w2', buzzId: 'c' }, 21_000)
    expect(won.outcome).toMatchObject({ accepted: true, winnerId: 'p3', reactionMs: 1_000 })
    // The original winner's duplicate still returns its original (accepted) outcome.
    expect(pressBuzzer(won.state, { playerId: 'p1', windowId: 'w1', buzzId: 'a' }, 22_000)).toMatchObject({
      duplicate: true,
      outcome: { accepted: true, winnerId: 'p1' },
    })
  })

  it('state stays JSON-serializable', () => {
    const r = pressBuzzer(openState(), { playerId: 'p1', windowId: 'w1', buzzId: 'a' }, 2_000)
    expect(JSON.parse(JSON.stringify(r.state))).toEqual(r.state)
  })
})

describe('simultaneous buzz arbitration (concurrency simulation)', () => {
  it('always yields exactly one winner — the first press processed — and rejects all others with its id', () => {
    const rng = createSeededRng(20261213)
    const players = Array.from({ length: 12 }, (_, i) => `player-${i}`)
    const winners = new Map<string, number>()
    for (let iteration = 0; iteration < 500; iteration++) {
      const windowId = `w-${iteration}`
      let state = openWindow(createBuzzerState(), {
        id: windowId,
        eligiblePlayerIds: players,
        opensAt: 10_000,
        closesAt: 20_000,
      })
      const order = shuffle(rng, players)
      const now = 12_345 // every press "arrives" at the same server time
      const outcomes = order.map((playerId) => {
        const r = pressBuzzer(state, { playerId, windowId, buzzId: `${playerId}-${iteration}` }, now)
        state = r.state
        return r.outcome
      })
      const accepted = outcomes.filter((o) => o.accepted)
      expect(accepted).toHaveLength(1)
      expect(accepted[0]).toMatchObject({ winnerId: order[0], reactionMs: 2_345 })
      for (const o of outcomes.slice(1)) {
        expect(o).toEqual({ accepted: false, windowId, reason: 'LOCKED', winnerId: order[0] })
      }
      expect(state.window?.winner?.playerId).toBe(order[0])
      winners.set(order[0]!, (winners.get(order[0]!) ?? 0) + 1)
    }
    // Shuffled orders spread wins across players (no positional bias in the arbiter).
    expect(winners.size).toBe(players.length)
  })

  it('is deterministic given the processing order', () => {
    const run = (seed: number) => {
      const rng = createSeededRng(seed)
      const result: string[] = []
      for (let i = 0; i < 50; i++) {
        let state = openWindow(createBuzzerState(), { id: 'w', eligiblePlayerIds: PLAYERS, opensAt: 0, closesAt: 10 })
        for (const p of shuffle(rng, PLAYERS)) {
          state = pressBuzzer(state, { playerId: p, windowId: 'w', buzzId: `${p}${i}` }, 5).state
        }
        result.push(state.window!.winner!.playerId)
      }
      return result
    }
    expect(run(7)).toEqual(run(7))
    expect(run(7)).not.toEqual(run(8))
  })

  it('ineligible and early presses interleaved with eligible ones never steal the win', () => {
    const rng = createSeededRng(99)
    for (let iteration = 0; iteration < 200; iteration++) {
      let state = openWindow(createBuzzerState(), {
        id: 'w',
        eligiblePlayerIds: ['a', 'b', 'c'],
        opensAt: 100,
        closesAt: 200,
      })
      const presses = shuffle(rng, [
        { playerId: 'dj', buzzId: 'dj1' },
        { playerId: 'a', buzzId: 'a1' },
        { playerId: 'b', buzzId: 'b1' },
        { playerId: 'c', buzzId: 'c1' },
        { playerId: 'spectator', buzzId: 's1' },
      ])
      const firstEligible = presses.find((p) => ['a', 'b', 'c'].includes(p.playerId))!.playerId
      for (const p of presses) state = pressBuzzer(state, { ...p, windowId: 'w' }, 150).state
      expect(state.window?.winner?.playerId).toBe(firstEligible)
    }
  })
})

describe('bounded bookkeeping (regression: unbounded idempotency ledger)', () => {
  it('never records presses for a window other than the current one (they still count towards the rate limit)', () => {
    let s = openState(PLAYERS, 0, 1_000_000)
    for (let i = 0; i < 1_000; i++) {
      const r = pressBuzzer(s, { playerId: 'p1', windowId: `junk-${i}`, buzzId: `junk-buzz-${i}-${'x'.repeat(40)}` }, i * 1_000)
      expect(r.outcome).toMatchObject({ accepted: false, reason: 'STALE_WINDOW' })
      s = r.state
    }
    expect(s.ledger).toEqual({})
    expect(findOutcome(s, 'p1', 'junk-buzz-0')).toBeNull()
    // Stale presses still consume the per-player budget.
    for (let i = 0; i < RATE_LIMITS.buzzPerSecond; i++) {
      s = pressBuzzer(s, { playerId: 'p2', windowId: 'stale', buzzId: `s${i}` }, 2_000_000).state
    }
    expect(pressBuzzer(s, { playerId: 'p2', windowId: 'w1', buzzId: 'real' }, 2_000_000).outcome).toMatchObject({
      reason: 'RATE_LIMITED',
    })
  })

  it('keeps at most LEDGER_LIMIT_PER_PLAYER outcomes per player for the current window', () => {
    let s = openState(['p2'], 0, 10_000_000)
    for (let i = 0; i < 5_000; i++) {
      // Spaced out so the rate limit never triggers: every press is processed and recorded.
      const r = pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: `b-${i}-${'y'.repeat(60)}` }, i * 1_000)
      expect(r.outcome).toMatchObject({ reason: 'NOT_ELIGIBLE' })
      s = r.state
    }
    expect(s.ledger.p1).toHaveLength(LEDGER_LIMIT_PER_PLAYER)
    expect(JSON.stringify(s).length).toBeLessThan(4_000)
    // The most recent outcomes are still idempotent.
    const last = `b-4999-${'y'.repeat(60)}`
    expect(pressBuzzer(s, { playerId: 'p1', windowId: 'w1', buzzId: last }, 6_000_000)).toMatchObject({ duplicate: true })
  })

  it('a new window clears the ledger but the winner stays idempotent; window id history is capped', () => {
    const won = pressBuzzer(openState(), { playerId: 'p1', windowId: 'w1', buzzId: 'win' }, 2_000)
    const lost = pressBuzzer(won.state, { playerId: 'p2', windowId: 'w1', buzzId: 'lose' }, 2_100)
    expect(lost.state.ledger.p2).toHaveLength(1)
    let s = openWindow(lost.state, { id: 'w2', eligiblePlayerIds: PLAYERS, opensAt: 3_000, closesAt: 4_000 })
    expect(s.ledger).toEqual({})
    expect(findOutcome(s, 'p1', 'win')).toMatchObject({ accepted: true, windowId: 'w1', winnerId: 'p1' })
    expect(findOutcome(s, 'p1', 'win', 'w2')).toBeNull()
    for (let i = 3; i < 200; i++) {
      s = openWindow(s, { id: `w${i}`, eligiblePlayerIds: PLAYERS, opensAt: i * 10_000, closesAt: i * 10_000 + 1 })
    }
    expect(s.windowIds.length).toBeLessThanOrEqual(WINDOW_HISTORY_LIMIT)
    expect(s.winners.length).toBeLessThanOrEqual(WINDOW_HISTORY_LIMIT)
  })

  it('a press for an older window that was won reports that window winner', () => {
    const won = pressBuzzer(openState(), { playerId: 'p1', windowId: 'w1', buzzId: 'a' }, 2_000)
    const steal = openWindow(won.state, { id: 'w2', eligiblePlayerIds: ['p2'], opensAt: 5_000, closesAt: 9_000 })
    expect(pressBuzzer(steal, { playerId: 'p3', windowId: 'w1', buzzId: 'late' }, 6_000).outcome).toEqual({
      accepted: false,
      windowId: 'w1',
      reason: 'STALE_WINDOW',
      winnerId: 'p1',
    })
    expect(pressBuzzer(steal, { playerId: 'p3', windowId: 'nope', buzzId: 'x' }, 6_000).outcome).toMatchObject({
      reason: 'STALE_WINDOW',
      winnerId: null,
    })
  })

  it('evaluatePress arbitrates read-only (no ledger, no rate-limit accounting)', () => {
    const s = openState()
    const frozen = JSON.stringify(s)
    for (let i = 0; i < 100; i++) {
      expect(evaluatePress(s, { playerId: 'p1', windowId: 'w1', buzzId: `e${i}` }, 2_000)).toMatchObject({ accepted: true })
    }
    expect(evaluatePress(s, { playerId: 'dj', windowId: 'w1', buzzId: 'd' }, 2_000)).toMatchObject({ reason: 'NOT_ELIGIBLE' })
    expect(JSON.stringify(s)).toBe(frozen)
  })
})
