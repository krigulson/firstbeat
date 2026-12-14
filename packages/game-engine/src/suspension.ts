/**
 * PAUSED / RECOVERING overlays (docs/GAME_STATE_MACHINE.md §8).
 *
 * Suspending COUNTDOWN / LISTENING / STEAL freezes the clip timeline into a resume point; resuming
 * re-enters via COUNTDOWN (audio was playing) — or via PREPARING_PLAYBACK if the controller lost
 * the prepared clip — and the buzz window continues with its remaining time. Every other phase
 * simply gets `deadline = now + remaining`.
 */
import type { Ctx } from './context'
import { setPhase, suspend } from './context'
import { controllerReady, freezePlayingPhase } from './playback'
import { applyPendingAutoReply, currentAttempt, enterCountdown, enterPreparing, openBuzzPhase } from './round-flow'
import { PLAYBACK_CRITICAL_PHASES, PLAYING_PHASES, isOneOf } from './transitions'

export function pauseGame(ctx: Ctx, at: number): void {
  if (isOneOf(ctx.s.phase, PLAYING_PHASES)) freezePlayingPhase(ctx, at)
  suspend(ctx, 'PAUSED', null, at)
}

/**
 * Ends the overlay and restarts the frozen phase timer (`deadline = at + remaining`). A reply to
 * REQUEST_AUTO_TRACK that arrived while suspended is applied now instead.
 */
export function restoreSuspendedPhase(ctx: Ctx, at: number): void {
  if (applyPendingAutoReply(ctx, at)) return
  const s = ctx.s
  const remaining = s.suspension?.remainingMs ?? null
  setPhase(ctx, s.phase, at, remaining == null ? null : at + remaining)
  const round = s.round
  const attempt = round ? currentAttempt(round) : null
  if (s.phase === 'ANSWERING' && attempt) attempt.deadline = s.deadline
}

/** Host RESUME from PAUSED. */
export function resumeFromPause(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round
  if (!round) {
    restoreSuspendedPhase(ctx, at)
    return
  }
  switch (s.phase) {
    case 'PREPARING_PLAYBACK':
    case 'COUNTDOWN':
      if (controllerReady(s)) enterCountdown(ctx, at)
      else enterPreparing(ctx, at)
      return
    case 'LISTENING':
    case 'STEAL': {
      const point = round.resumePoint
      if (!point) {
        restoreSuspendedPhase(ctx, at)
        return
      }
      if (point.wasPlaying) {
        if (controllerReady(s)) enterCountdown(ctx, at)
        else enterPreparing(ctx, at)
        return
      }
      round.resumePoint = null
      openBuzzPhase(ctx, point.phase, at, point.windowRemainingMs, point.eligiblePlayerIds, point.elapsedOpenMs)
      return
    }
    default:
      restoreSuspendedPhase(ctx, at)
  }
}

/**
 * Resolves a playback fault: the clip is prepared again on the current controller, then COUNTDOWN
 * continues where the round stopped. If the controller is still unreachable the room goes straight
 * back to RECOVERING.
 */
export function resolveRecovery(ctx: Ctx, at: number): void {
  if (isOneOf(ctx.s.phase, PLAYBACK_CRITICAL_PHASES)) enterPreparing(ctx, at)
  else restoreSuspendedPhase(ctx, at)
}

/** Host RESUME from RECOVERING. */
export function resumeFromRecovery(ctx: Ctx, at: number): void {
  if (ctx.s.suspension?.reason === 'server_restart') restoreSuspendedPhase(ctx, at)
  else resolveRecovery(ctx, at)
}
