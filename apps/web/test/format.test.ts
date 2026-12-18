import { describe, expect, it } from 'vitest'
import { formatClock, isValidRoomCode, joinUrl, normalizeRoomCode, roomCodeFromScan } from '../src/lib/format'
import { rankPlayers } from '../src/lib/game'
import type { PublicPlayer } from '@firstbeat/shared'

describe('room codes', () => {
  it('normalizes user input', () => {
    expect(normalizeRoomCode(' q7f-8k ')).toBe('Q7F8K')
    expect(isValidRoomCode('Q7F8K')).toBe(true)
    expect(isValidRoomCode('Q0F8K')).toBe(false) // 0 is not in the alphabet
    expect(isValidRoomCode('Q7F8')).toBe(false)
  })

  it('extracts codes from scanned join links', () => {
    expect(roomCodeFromScan('https://firstbeat.app/join/Q7F8K')).toBe('Q7F8K')
    expect(roomCodeFromScan('https://firstbeat.app/join/q7f8k?x=1')).toBe('Q7F8K')
    expect(roomCodeFromScan('Q7F8K')).toBe('Q7F8K')
    expect(roomCodeFromScan('https://example.com/hello')).toBeNull()
  })

  it('builds join URLs', () => {
    expect(joinUrl('Q7F8K', 'https://x.test')).toBe('https://x.test/join/Q7F8K')
  })
})

describe('formatting', () => {
  it('formats clip clocks', () => {
    expect(formatClock(7_400)).toBe('0:07')
    expect(formatClock(61_000)).toBe('1:01')
    expect(formatClock(-5)).toBe('0:00')
  })
})

describe('rankPlayers', () => {
  const p = (id: string, score: number, seat: number): PublicPlayer => ({
    id,
    name: id,
    avatar: { emoji: '🎧', hue: 0 },
    isHost: false,
    isDj: false,
    connected: true,
    score,
    seat,
    latencyMs: null,
    streak: 0,
  })

  it('uses competition ranking with ties and seat order', () => {
    const ranked = rankPlayers([p('a', 10, 0), p('b', 20, 1), p('c', 10, 2), p('d', 5, 3)])
    expect(ranked.map((r) => [r.player.id, r.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 2],
      ['d', 4],
    ])
  })

  it('computes rank changes from previous ranks', () => {
    const ranked = rankPlayers([p('a', 10, 0), p('b', 20, 1)], { a: 1, b: 2 })
    expect(ranked.find((r) => r.player.id === 'b')?.rankChange).toBe(1)
    expect(ranked.find((r) => r.player.id === 'a')?.rankChange).toBe(-1)
  })
})
