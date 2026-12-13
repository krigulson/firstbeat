import { describe, expect, it } from 'vitest'
import { createSeededRng } from '@firstbeat/shared'
import { chooseNextDj, roundRobinAfter, type RotationInput } from '../src'
import { Harness, TIMINGS } from './harness'

const players = [
  { id: 'a', seat: 0, connected: true },
  { id: 'b', seat: 1, connected: true },
  { id: 'c', seat: 2, connected: true },
  { id: 'd', seat: 3, connected: true },
]

function input(overrides: Partial<RotationInput>): RotationInput {
  return {
    rule: 'winner_takes_dj',
    currentDjId: 'a',
    currentDjSeat: 0,
    players,
    attempts: [],
    roundPoints: {},
    rng: createSeededRng(1),
    ...overrides,
  }
}

describe('chooseNextDj', () => {
  it('winner_takes_dj: most round points wins', () => {
    expect(chooseNextDj(input({ roundPoints: { b: 5, c: 15, d: 10 } }))).toBe('c')
  })

  it('winner_takes_dj: ties go to the earliest correct buzz', () => {
    const attempts = [
      { playerId: 'd', acceptedAt: 100, verdicts: { title: 'incorrect' as const } },
      { playerId: 'c', acceptedAt: 200, verdicts: { artist: 'correct' as const } },
      { playerId: 'd', acceptedAt: 300, verdicts: { title: 'correct' as const } },
    ]
    expect(chooseNextDj(input({ roundPoints: { c: 10, d: 10 }, attempts }))).toBe('c')
  })

  it('winner_takes_dj: nobody scored (> 0) → round-robin fallback', () => {
    expect(chooseNextDj(input({ roundPoints: { b: 0, c: -3 } }))).toBe('b')
    expect(chooseNextDj(input({ currentDjId: 'c', currentDjSeat: 2 }))).toBe('d')
    expect(chooseNextDj(input({ currentDjId: 'd', currentDjSeat: 3 }))).toBe('a')
  })

  it('winner_takes_dj: disconnected winners are not candidates', () => {
    const offline = players.map((p) => (p.id === 'c' ? { ...p, connected: false } : p))
    expect(chooseNextDj(input({ players: offline, roundPoints: { c: 20, b: 5 } }))).toBe('b')
  })

  it('first_correct: the first attempt with a correct criterion', () => {
    const attempts = [
      { playerId: 'b', acceptedAt: 1, verdicts: { title: 'incorrect' as const } },
      { playerId: 'd', acceptedAt: 2, verdicts: { year: 'correct' as const } },
      { playerId: 'c', acceptedAt: 3, verdicts: { title: 'correct' as const } },
    ]
    expect(chooseNextDj(input({ rule: 'first_correct', attempts }))).toBe('d')
    expect(chooseNextDj(input({ rule: 'first_correct', attempts: attempts.slice(0, 1) }))).toBe('b')
  })

  it('round_robin: next connected seat after the DJ, wrapping and skipping offline players', () => {
    const offline = players.map((p) => (p.id === 'b' ? { ...p, connected: false } : p))
    expect(chooseNextDj(input({ rule: 'round_robin', players: offline }))).toBe('c')
    expect(roundRobinAfter(players, 3, 'd')).toBe('a')
    // The DJ already left: their seat still anchors the rotation.
    expect(chooseNextDj(input({ rule: 'round_robin', currentDjId: 'x', currentDjSeat: 1 }))).toBe('c')
  })

  it('random: uniform among connected players except the current DJ', () => {
    const seen = new Set<string>()
    const rng = createSeededRng(3)
    for (let i = 0; i < 100; i++) seen.add(chooseNextDj(input({ rule: 'random', rng }))!)
    expect([...seen].sort()).toEqual(['b', 'c', 'd'])
  })

  it('the current DJ is chosen again only when they are the only candidate', () => {
    const alone = players.map((p) => (p.id === 'a' ? p : { ...p, connected: false }))
    for (const rule of ['winner_takes_dj', 'first_correct', 'round_robin', 'random'] as const) {
      expect(chooseNextDj(input({ rule, players: alone }))).toBe('a')
      expect(chooseNextDj(input({ rule }))).not.toBe('a')
    }
    expect(chooseNextDj(input({ players: players.map((p) => ({ ...p, connected: false })) }))).toBeNull()
  })
})

describe('DJ rotation in the engine', () => {
  it('2-player game: the other player is always the next DJ', () => {
    const h = new Harness({ players: 2, settings: { rounds: 4 } })
    h.start()
    const djs = [h.dj()]
    for (let r = 0; r < 3; r++) {
      h.toListening()
      h.next() // nobody buzzes
      expect(h.round().reveal!.nextDjId).not.toBe(h.dj())
      h.finishRound()
      djs.push(h.dj())
    }
    for (let i = 1; i < djs.length; i++) expect(djs[i]).not.toBe(djs[i - 1])
  })

  it('winner_takes_dj in a real round: the top scorer becomes DJ; last round has no next DJ', () => {
    const h = new Harness({ players: 4, settings: { rounds: 2 } })
    h.start()
    const track = h.toListening()
    const [a, b] = h.nonDj()
    h.answerFully(a!, { year: String(track.originalYear) }) // 5
    h.advance(TIMINGS.answerResultMs)
    h.answerFully(b!, { title: track.title, artist: track.artists[0] }) // 15
    h.advance(TIMINGS.answerResultMs)
    expect(h.round().reveal!.nextDjId).toBe(b)
    h.finishRound()
    expect(h.dj()).toBe(b)
    expect(h.round().number).toBe(2)
    h.toListening()
    h.next()
    expect(h.round().reveal!.nextDjId).toBeNull()
  })

  it('a next DJ who disconnected before the round starts is replaced round-robin', () => {
    const h = new Harness({ players: 4, settings: { rounds: 2, djRotation: 'round_robin' } })
    h.start()
    h.toListening()
    h.next()
    const next = h.round().reveal!.nextDjId!
    h.setConnected(next, false)
    h.finishRound()
    expect(h.dj()).not.toBe(next)
    expect(h.pub().players.find((p) => p.id === h.dj())!.connected).toBe(true)
  })
})
