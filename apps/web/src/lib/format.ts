import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@firstbeat/shared'

/** 67_000 → "1:07". Negative values clamp to 0. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

/** Whole seconds remaining, rounded up (a countdown shows "1" until it truly hits 0). */
export function ceilSeconds(ms: number): number {
  return Math.max(0, Math.ceil(ms / 1000))
}

/** Normalizes user input into a room code candidate (uppercase, no spaces/dashes). */
export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').slice(0, ROOM_CODE_LENGTH)
}

export function isValidRoomCode(code: string): boolean {
  return code.length === ROOM_CODE_LENGTH && [...code].every((ch) => ROOM_CODE_ALPHABET.includes(ch))
}

/** Extracts a room code from a scanned join URL (".../join/Q7F8K") or a bare code. */
export function roomCodeFromScan(raw: string): string | null {
  const trimmed = raw.trim()
  const match = /\/(?:join|room|tv)\/([A-Za-z0-9]{5})(?:[/?#]|$)/.exec(trimmed)
  if (match) {
    const fromUrl = normalizeRoomCode(match[1]!)
    return isValidRoomCode(fromUrl) ? fromUrl : null
  }
  // A bare code only (never truncate arbitrary text/URLs into a "code").
  if (!/^[A-Za-z0-9 -]{5,7}$/.test(trimmed)) return null
  const bare = normalizeRoomCode(trimmed)
  return bare.length === trimmed.replace(/[\s-]/g, '').length && isValidRoomCode(bare) ? bare : null
}

export function formatSignedPoints(points: number): { sign: string; n: number } {
  return { sign: points > 0 ? '+' : points < 0 ? '−' : '', n: Math.abs(points) }
}

export function formatPercent(value: number | null): string {
  if (value == null) return '–'
  return `${Math.round(value * 100)}%`
}

export function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`
}

export function joinUrl(code: string, origin: string = typeof location === 'undefined' ? '' : location.origin): string {
  return `${origin}/join/${code}`
}
