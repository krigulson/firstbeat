/**
 * Buzzer Engine — server-authoritative buzz-window arbitration.
 *
 * Pure and deterministic: plain JSON-serializable data in, new data out. It never reads the clock
 * (`now` is the SERVER receive time passed in by the caller), never uses randomness and never
 * accepts client timestamps.
 *
 * Model
 *  - At most one buzz window is current. A window has an id, a fixed set of eligible player ids and
 *    a time range `[opensAt, closesAt)`.
 *  - The FIRST eligible press processed for the open window wins; the window is then `locked` and
 *    every later press for it is rejected with the winner's id. Because callers process presses one
 *    at a time (Node's single thread), arbitration is atomic: server receive order decides.
 *  - Opening a new window (e.g. a steal) replaces the current one; presses for older windows are
 *    rejected as stale.
 *  - Every outcome except RATE_LIMITED is stored in an idempotency ledger keyed by
 *    (playerId, buzzId): re-sending the same buzz returns the same outcome and changes nothing.
 *  - Per-player spam protection: at most `maxPresses` processed presses per rolling `rateWindowMs`.
 *    Excess presses are rejected with RATE_LIMITED before arbitration and are not recorded.
 */
import { RATE_LIMITS } from '@firstbeat/shared'

export interface BuzzWindowSpec {
  id: string
  eligiblePlayerIds: readonly string[]
  /** Server time from which presses are accepted (inclusive). */
  opensAt: number
  /** Server time from which presses are too late (exclusive end of the window). */
  closesAt: number
}

/**
 * open   – accepting presses (subject to the time range)
 * locked – a winner was accepted
 * closed – closed without a winner (expired, cancelled or suspended)
 */
export type BuzzWindowStatus = 'open' | 'locked' | 'closed'

export interface BuzzWinner {
  playerId: string
  buzzId: string
  /** Server receive time of the winning press. */
  acceptedAt: number
  /** ms between the window opening and the server receiving the winning press. */
  reactionMs: number
}

export interface BuzzWindow {
  id: string
  eligiblePlayerIds: string[]
  opensAt: number
  closesAt: number
  status: BuzzWindowStatus
  winner: BuzzWinner | null
  closedAt: number | null
}

export const BUZZ_REJECT_REASONS = [
  'NO_WINDOW',
  'STALE_WINDOW',
  'LOCKED',
  'CLOSED',
  'TOO_EARLY',
  'TOO_LATE',
  'NOT_ELIGIBLE',
  'RATE_LIMITED',
] as const

export type BuzzRejectReason = (typeof BUZZ_REJECT_REASONS)[number]

export type BuzzOutcome =
  | { accepted: true; windowId: string; winnerId: string; acceptedAt: number; reactionMs: number }
  | { accepted: false; windowId: string; reason: BuzzRejectReason; winnerId: string | null }

export interface BuzzerState {
  window: BuzzWindow | null
  /** Every window id opened so far (window ids must be unique). */
  windowIds: string[]
  /** Idempotency ledger: playerId → buzzId → first outcome. */
  ledger: Record<string, Record<string, BuzzOutcome>>
  /** Rate limiting: playerId → server receive times of recently processed presses. */
  recent: Record<string, number[]>
}

export interface BuzzPress {
  playerId: string
  windowId: string
  buzzId: string
}

export interface BuzzerConfig {
  /** Max processed presses per player within `rateWindowMs`. */
  maxPresses: number
  rateWindowMs: number
}

export const DEFAULT_BUZZER_CONFIG: BuzzerConfig = {
  maxPresses: RATE_LIMITS.buzzPerSecond,
  rateWindowMs: 1_000,
}

export interface PressResult {
  state: BuzzerState
  outcome: BuzzOutcome
  /** True if this (playerId, buzzId) was processed before; `state` is then unchanged. */
  duplicate: boolean
}

export function createBuzzerState(): BuzzerState {
  return { window: null, windowIds: [], ledger: {}, recent: {} }
}

/**
 * Opens a new window, replacing (and closing) the current one. Use this for the first window of a
 * round and again for steal windows with a new eligible set. Throws on an invalid spec — that is a
 * programming error, not a player action.
 */
export function openWindow(state: BuzzerState, spec: BuzzWindowSpec): BuzzerState {
  if (spec.id.length === 0) throw new Error('Buzz window id must not be empty')
  if (state.windowIds.includes(spec.id)) throw new Error(`Buzz window id reused: ${spec.id}`)
  if (!Number.isFinite(spec.opensAt) || !Number.isFinite(spec.closesAt) || spec.closesAt <= spec.opensAt) {
    throw new Error('Buzz window must satisfy opensAt < closesAt')
  }
  return {
    ...state,
    window: {
      id: spec.id,
      eligiblePlayerIds: [...new Set(spec.eligiblePlayerIds)],
      opensAt: spec.opensAt,
      closesAt: spec.closesAt,
      status: 'open',
      winner: null,
      closedAt: null,
    },
    windowIds: [...state.windowIds, spec.id],
  }
}

/** Closes the current window without a winner. No-op if there is none or it is already locked/closed. */
export function closeWindow(state: BuzzerState, now: number): BuzzerState {
  const w = state.window
  if (!w || w.status !== 'open') return state
  return { ...state, window: { ...w, status: 'closed', closedAt: now } }
}

/** Closes the current window if its time range has ended (`now >= closesAt`). */
export function closeExpiredWindow(state: BuzzerState, now: number): BuzzerState {
  const w = state.window
  if (!w || w.status !== 'open' || now < w.closesAt) return state
  return closeWindow(state, w.closesAt)
}

/** Whether the current window accepts presses at `now` (ignoring per-player eligibility). */
export function isWindowOpen(state: BuzzerState, now: number): boolean {
  const w = state.window
  return !!w && w.status === 'open' && now >= w.opensAt && now < w.closesAt
}

/** Whether `playerId` could win the current window with a press at `now` (ignores rate limiting). */
export function canPlayerBuzz(state: BuzzerState, playerId: string, now: number): boolean {
  return isWindowOpen(state, now) && state.window!.eligiblePlayerIds.includes(playerId)
}

/** The stored outcome of an earlier press, or null. */
export function findOutcome(state: BuzzerState, playerId: string, buzzId: string): BuzzOutcome | null {
  return state.ledger[playerId]?.[buzzId] ?? null
}

/**
 * Arbitrates one press at server receive time `now`. Order of checks:
 * duplicate → rate limit → window exists → window id current → locked → closed → too early →
 * too late → eligibility → accept (window becomes locked).
 */
export function pressBuzzer(
  state: BuzzerState,
  press: BuzzPress,
  now: number,
  config: BuzzerConfig = DEFAULT_BUZZER_CONFIG,
): PressResult {
  const previous = findOutcome(state, press.playerId, press.buzzId)
  if (previous) return { state, outcome: previous, duplicate: true }

  const cutoff = now - config.rateWindowMs
  const recent = (state.recent[press.playerId] ?? []).filter((t) => t > cutoff)
  if (recent.length >= config.maxPresses) {
    return {
      state,
      outcome: { accepted: false, windowId: press.windowId, reason: 'RATE_LIMITED', winnerId: null },
      duplicate: false,
    }
  }

  const outcome = arbitrate(state.window, press, now)
  let window = state.window
  if (outcome.accepted && window) {
    window = {
      ...window,
      status: 'locked',
      closedAt: now,
      winner: { playerId: press.playerId, buzzId: press.buzzId, acceptedAt: now, reactionMs: outcome.reactionMs },
    }
  }
  const next: BuzzerState = {
    ...state,
    window,
    ledger: {
      ...state.ledger,
      [press.playerId]: { ...state.ledger[press.playerId], [press.buzzId]: outcome },
    },
    recent: { ...state.recent, [press.playerId]: [...recent, now] },
  }
  return { state: next, outcome, duplicate: false }
}

function arbitrate(window: BuzzWindow | null, press: BuzzPress, now: number): BuzzOutcome {
  const reject = (reason: BuzzRejectReason, winnerId: string | null = null): BuzzOutcome => ({
    accepted: false,
    windowId: press.windowId,
    reason,
    winnerId,
  })
  if (!window) return reject('NO_WINDOW')
  if (window.id !== press.windowId) return reject('STALE_WINDOW')
  if (window.status === 'locked') return reject('LOCKED', window.winner?.playerId ?? null)
  if (window.status === 'closed') return reject('CLOSED')
  if (now < window.opensAt) return reject('TOO_EARLY')
  if (now >= window.closesAt) return reject('TOO_LATE')
  if (!window.eligiblePlayerIds.includes(press.playerId)) return reject('NOT_ELIGIBLE')
  return {
    accepted: true,
    windowId: window.id,
    winnerId: press.playerId,
    acceptedAt: now,
    reactionMs: now - window.opensAt,
  }
}
