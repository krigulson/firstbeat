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
 *    rejected as stale (with that window's winner, if it had one).
 *  - Bounded bookkeeping (a pressed-but-rejected buzz must never grow the state without limit):
 *    the idempotency ledger only holds outcomes of presses FOR THE CURRENT WINDOW, at most
 *    `LEDGER_LIMIT_PER_PLAYER` per player (oldest evicted), and is cleared when a new window opens.
 *    Winners are kept separately (`winners`, last `WINDOW_HISTORY_LIMIT` windows) so a winner's
 *    retry stays idempotent after the window changed. Presses for other windows are never recorded.
 *    Re-arbitrating an evicted press yields the same outcome (eligibility is fixed per window and a
 *    locked window stays locked), so eviction never changes an answer.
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

/** Max idempotency entries kept per player for the current window (oldest evicted first). */
export const LEDGER_LIMIT_PER_PLAYER = 8
/** Number of recent window ids / winners remembered (reuse guard and winner idempotency). */
export const WINDOW_HISTORY_LIMIT = 32

export interface LedgerEntry {
  buzzId: string
  outcome: BuzzOutcome
}

/** Winner of an earlier (or the current) window. */
export interface WindowWinnerRecord extends BuzzWinner {
  windowId: string
}

export interface BuzzerState {
  window: BuzzWindow | null
  /** The most recent window ids opened (window ids must be unique; capped at WINDOW_HISTORY_LIMIT). */
  windowIds: string[]
  /**
   * Idempotency ledger for the CURRENT window only: playerId → its latest outcomes (oldest first,
   * at most LEDGER_LIMIT_PER_PLAYER). Cleared when a new window opens.
   */
  ledger: Record<string, LedgerEntry[]>
  /** Winners of the most recent windows (capped at WINDOW_HISTORY_LIMIT). */
  winners: WindowWinnerRecord[]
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
  return { window: null, windowIds: [], ledger: {}, winners: [], recent: {} }
}

/**
 * Opens a new window, replacing (and closing) the current one. Use this for the first window of a
 * round and again for steal windows with a new eligible set. Throws on an invalid spec — that is a
 * programming error, not a player action.
 */
export function openWindow(state: BuzzerState, spec: BuzzWindowSpec): BuzzerState {
  if (spec.id.length === 0) throw new Error('Buzz window id must not be empty')
  if (state.windowIds.includes(spec.id) || state.window?.id === spec.id) throw new Error(`Buzz window id reused: ${spec.id}`)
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
    windowIds: [...state.windowIds, spec.id].slice(-WINDOW_HISTORY_LIMIT),
    // The ledger only ever describes the current window.
    ledger: {},
    winners: [...(state.winners ?? [])],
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

/**
 * The stored outcome of an earlier press, or null. Looks at the current window's ledger and the
 * remembered winners. With `windowId`, only an outcome for that window matches.
 */
export function findOutcome(
  state: BuzzerState,
  playerId: string,
  buzzId: string,
  windowId?: string,
): BuzzOutcome | null {
  const entries = state.ledger[playerId]
  if (Array.isArray(entries)) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!
      if (entry.buzzId === buzzId && (windowId == null || entry.outcome.windowId === windowId)) return entry.outcome
    }
  }
  const won = (state.winners ?? []).find(
    (w) => w.playerId === playerId && w.buzzId === buzzId && (windowId == null || w.windowId === windowId),
  )
  return won ? acceptedOutcome(won) : null
}

/** The winner of window `windowId` (current or remembered), or null. */
export function windowWinner(state: BuzzerState, windowId: string): WindowWinnerRecord | null {
  const current = state.window
  if (current?.id === windowId && current.winner) return { ...current.winner, windowId }
  return (state.winners ?? []).find((w) => w.windowId === windowId) ?? null
}

function acceptedOutcome(w: WindowWinnerRecord): BuzzOutcome {
  return { accepted: true, windowId: w.windowId, winnerId: w.playerId, acceptedAt: w.acceptedAt, reactionMs: w.reactionMs }
}

/**
 * Arbitrates a press WITHOUT changing anything (no ledger entry, no rate-limit accounting). Use it to
 * answer presses that cannot win (e.g. while the round is suspended) at zero bookkeeping cost.
 */
export function evaluatePress(state: BuzzerState, press: BuzzPress, now: number): BuzzOutcome {
  return arbitrate(state, press, now)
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
  const previous = findOutcome(state, press.playerId, press.buzzId, press.windowId)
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

  const outcome = arbitrate(state, press, now)
  let window = state.window
  let winners = state.winners ?? []
  if (outcome.accepted && window) {
    const winner: BuzzWinner = { playerId: press.playerId, buzzId: press.buzzId, acceptedAt: now, reactionMs: outcome.reactionMs }
    window = { ...window, status: 'locked', closedAt: now, winner }
    winners = [...winners, { ...winner, windowId: window.id }].slice(-WINDOW_HISTORY_LIMIT)
  }
  // Only presses for the current window are remembered (bounded per player); the rest are answered
  // from the window history and never stored.
  const record = !!state.window && state.window.id === press.windowId
  const ledger = record ? appendLedger(state.ledger, press.playerId, { buzzId: press.buzzId, outcome }) : state.ledger
  const next: BuzzerState = { ...state, window, ledger, winners, recent: pruneRecent(state.recent, press.playerId, [...recent, now], cutoff) }
  return { state: next, outcome, duplicate: false }
}

function appendLedger(
  ledger: BuzzerState['ledger'],
  playerId: string,
  entry: LedgerEntry,
): BuzzerState['ledger'] {
  const own = Array.isArray(ledger[playerId]) ? ledger[playerId] : []
  return { ...ledger, [playerId]: [...own, entry].slice(-LEDGER_LIMIT_PER_PLAYER) }
}

/** Sets `playerId`'s press times and drops players whose presses all left the rolling window. */
function pruneRecent(
  recent: BuzzerState['recent'],
  playerId: string,
  times: number[],
  cutoff: number,
): BuzzerState['recent'] {
  const out: BuzzerState['recent'] = {}
  for (const [id, list] of Object.entries(recent)) {
    if (id !== playerId && list.some((t) => t > cutoff)) out[id] = list
  }
  out[playerId] = times
  return out
}

function arbitrate(state: BuzzerState, press: BuzzPress, now: number): BuzzOutcome {
  const window = state.window
  const reject = (reason: BuzzRejectReason, winnerId: string | null = null): BuzzOutcome => ({
    accepted: false,
    windowId: press.windowId,
    reason,
    winnerId,
  })
  if (!window) return reject('NO_WINDOW', windowWinner(state, press.windowId)?.playerId ?? null)
  if (window.id !== press.windowId) return reject('STALE_WINDOW', windowWinner(state, press.windowId)?.playerId ?? null)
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
