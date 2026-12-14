/**
 * Mutable working context for one `handle()` / `tick()` call. The facade runs every state-changing
 * call on a draft copy of the state and only commits it on success, so a rejected command can never
 * leave a partial change behind.
 */
import type { ErrorCode, GameEvent, GamePhase, Rng, TimingConfig } from '@firstbeat/shared'
import type { EngineEffect } from './contract'
import type { EngineState, RecoveryReason } from './model'
import { assertTransition, isRoundPhase } from './transitions'

export interface EngineDeps {
  rng: Rng
  newId: () => string
  timing: TimingConfig
}

export interface Ctx {
  s: EngineState
  deps: EngineDeps
  effects: EngineEffect[]
  /**
   * Set by handlers whose command turned out to change nothing (e.g. an unchanged connection
   * flag). The facade then keeps the committed state and does not bump the version.
   */
  noop?: boolean
  /** Command-specific outcome returned with a successful result (EngineResult.outcome). */
  outcome?: { buzz?: { accepted: boolean; winnerId: string | null } }
}

/** A validation failure: the command is rejected and nothing changes. */
export class EngineError extends Error {
  constructor(
    readonly code: ErrorCode,
    message?: string,
  ) {
    super(message ?? code)
    this.name = 'EngineError'
  }
}

export function fail(code: ErrorCode, message?: string): never {
  throw new EngineError(code, message)
}

export function emit(ctx: Ctx, effect: EngineEffect): void {
  ctx.effects.push(effect)
}

export function emitEvent(ctx: Ctx, event: GameEvent): void {
  ctx.effects.push({ type: 'EVENT', event })
}

export function publicPhase(s: EngineState): GamePhase {
  return s.suspension ? s.suspension.kind : s.phase
}

/**
 * Moves to `to` (leaving any suspension) and asserts the public transition against the table.
 */
export function setPhase(ctx: Ctx, to: GamePhase, at: number, deadline: number | null): void {
  const s = ctx.s
  assertTransition(publicPhase(s), to)
  s.suspension = null
  s.phase = to
  s.phaseStartedAt = at
  s.deadline = deadline
}

/**
 * Changes the underlying phase while a suspension stays in place (e.g. the DJ was replaced while
 * the game is paused). The timer of the new phase starts when the suspension ends.
 */
export function setPhaseUnderSuspension(ctx: Ctx, to: GamePhase, at: number, timerMs: number | null): void {
  const s = ctx.s
  const suspension = s.suspension
  if (!suspension) throw new Error('setPhaseUnderSuspension without a suspension')
  if (!isRoundPhase(to)) throw new Error(`Cannot move to ${to} under a suspension`)
  s.phase = to
  s.phaseStartedAt = at
  s.deadline = null
  suspension.remainingMs = timerMs
}

/** Arms the timer of the current phase, respecting a suspension (frozen until it ends). */
export function armTimer(ctx: Ctx, at: number, ms: number | null): void {
  const s = ctx.s
  if (s.suspension) {
    s.suspension.remainingMs = ms
    s.deadline = null
  } else {
    s.deadline = ms == null ? null : at + ms
  }
}

/** Puts a PAUSED / RECOVERING overlay over the current phase, freezing its timer. */
export function suspend(ctx: Ctx, kind: 'PAUSED' | 'RECOVERING', reason: RecoveryReason | null, at: number): void {
  const s = ctx.s
  const from = publicPhase(s)
  if (from !== kind) assertTransition(from, kind)
  const remainingMs = s.suspension
    ? s.suspension.remainingMs
    : s.deadline == null
      ? null
      : Math.max(0, s.deadline - at)
  s.suspension = { kind, reason: kind === 'RECOVERING' ? reason : null, since: at, remainingMs }
  s.deadline = null
}

/** Deadline of the current phase as clients see it (frozen timers are projected from `now`). */
export function effectiveDeadline(s: EngineState, now: number): number | null {
  if (s.suspension) return s.suspension.remainingMs == null ? null : now + s.suspension.remainingMs
  return s.deadline
}
