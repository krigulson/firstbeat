/**
 * Deadlines. The engine never schedules anything itself: it exposes the earliest pending deadline
 * and processes every due deadline in `tick(now)`, each at its own scheduled time (so a late tick
 * cascades through phases exactly as if it had been on time) — but never earlier than the start of
 * the current phase / suspension (`processingFloor`).
 */
import type { TimingConfig } from '@firstbeat/shared'
import type { Ctx } from './context'
import { migrateHost } from './membership'
import type { EngineState } from './model'
import { markStatus } from './playback'
import { findPlayer } from './players'
import {
  abandonRoundWithoutTrack,
  advanceAfterRound,
  afterValidation,
  autoSelectTrack,
  currentAttempt,
  enterAnswering,
  enterBuzzPhase,
  enterRecovering,
  enterReveal,
  enterRoundComplete,
  enterTrackSelection,
  rejectPendingReviews,
  replaceDj,
  replacementDj,
  submitAttempt,
  usableSuggestions,
} from './round-flow'
import { closeOpenVotesAtDeadline } from './votes'

export type DeadlineKind = 'phase' | 'host_grace' | 'dj_grace' | 'play_start'

export interface PendingDeadline {
  kind: DeadlineKind
  at: number
}

/**
 * Earliest time a due deadline may be processed at: never before the current phase / suspension
 * started (a grace period that became actionable later must not run back-dated).
 */
export function processingFloor(s: EngineState): number {
  return Math.max(s.phaseStartedAt, s.suspension?.since ?? Number.NEGATIVE_INFINITY)
}

/** Order used when several deadlines fall on the same millisecond. */
const PRIORITY: Record<DeadlineKind, number> = { host_grace: 0, dj_grace: 1, play_start: 2, phase: 3 }

export function pendingDeadlines(s: EngineState, timing: TimingConfig): PendingDeadline[] {
  const out: PendingDeadline[] = []
  if (s.phase === 'ABORTED') return out
  if (!s.suspension && s.deadline != null) out.push({ kind: 'phase', at: s.deadline })

  const host = findPlayer(s, s.hostId)
  if (host && !host.connected && host.disconnectedAt != null && s.players.some((p) => p.connected)) {
    out.push({ kind: 'host_grace', at: host.disconnectedAt + timing.hostDisconnectGraceMs })
  }

  const round = s.round
  if (round) {
    const dj = findPlayer(s, round.djId)
    const djOffline = !!dj && !dj.connected && dj.disconnectedAt != null && round.djGraceHandledFor !== dj.disconnectedAt
    const selecting = !s.suspension && s.phase === 'TRACK_SELECTION' && !round.track && !round.awaitingAutoTrack
    const djLost = s.suspension?.kind === 'RECOVERING' && s.suspension.reason === 'dj_lost'
    if (dj && djOffline && (selecting || djLost)) {
      // The grace only counts active time of the current segment: TRACK_SELECTION since it started
      // or was resumed, RECOVERING(dj_lost) since it was entered. Time spent PAUSED / RECOVERING
      // (or offline before the segment began) never counts, so a resume cannot run a back-dated
      // grace cascade.
      const segmentStart = selecting ? s.phaseStartedAt : s.suspension!.since
      out.push({ kind: 'dj_grace', at: Math.max(dj.disconnectedAt!, segmentStart) + timing.djDisconnectGraceMs })
    }
    if (!s.suspension && s.phase === 'LISTENING' && round.playback.playStartDeadline != null) {
      out.push({ kind: 'play_start', at: round.playback.playStartDeadline })
    }
  }
  return out
}

export function earliestDeadline(deadlines: readonly PendingDeadline[]): PendingDeadline | null {
  let best: PendingDeadline | null = null
  for (const d of deadlines) {
    if (!best || d.at < best.at || (d.at === best.at && PRIORITY[d.kind] < PRIORITY[best.kind])) best = d
  }
  return best
}

export function processDeadline(ctx: Ctx, deadline: PendingDeadline): void {
  const at = deadline.at
  switch (deadline.kind) {
    case 'host_grace':
      migrateHost(ctx, at)
      return
    case 'dj_grace':
      onDjGrace(ctx, at)
      return
    case 'play_start': {
      const round = ctx.s.round!
      round.playback.errorCode = 'playback_start_timeout'
      enterRecovering(ctx, 'playback_error', at)
      markStatus(round, 'error', round.playback.pausedAtClipMs, at)
      return
    }
    case 'phase':
      onPhaseDeadline(ctx, at)
  }
}

/** The DJ stayed offline for djDisconnectGraceMs. */
function onDjGrace(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  const dj = findPlayer(s, round.djId)
  const markHandled = () => {
    round.djGraceHandledFor = dj?.disconnectedAt ?? null
  }
  if (s.suspension?.kind === 'RECOVERING') {
    // Manual mode, the DJ (who operates playback) is gone mid-round.
    if (round.attempts.length > 0) {
      enterReveal(ctx, 'skipped', at)
      return
    }
    const next = replacementDj(s)
    if (next) replaceDj(ctx, next, at, false)
    else markHandled()
    return
  }
  // TRACK_SELECTION with an offline DJ.
  if (s.settings.playbackMode === 'manual') {
    const next = replacementDj(s)
    if (next) replaceDj(ctx, next, at, false)
    else markHandled()
    return
  }
  markHandled()
  autoSelectTrack(ctx, at)
}

function onPhaseDeadline(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round
  switch (s.phase) {
    case 'DJ_SELECTION':
      enterTrackSelection(ctx, at)
      return
    case 'TRACK_SELECTION':
      // Waiting for the server's automatic track: skip unless suggestions arrived meanwhile.
      if (round!.awaitingAutoTrack && usableSuggestions(s, round!).length === 0) abandonRoundWithoutTrack(ctx, at)
      else autoSelectTrack(ctx, at)
      return
    case 'PREPARING_PLAYBACK':
      round!.playback.errorCode = 'prepare_timeout'
      markStatus(round!, 'error', round!.playback.positionMs, at)
      enterRecovering(ctx, 'playback_error', at)
      return
    case 'COUNTDOWN':
      enterBuzzPhase(ctx, at)
      return
    case 'LISTENING':
    case 'STEAL':
      enterReveal(ctx, 'time_expired', at)
      return
    case 'BUZZ_LOCKED':
      enterAnswering(ctx, at)
      return
    case 'ANSWERING':
      submitAttempt(ctx, {}, at)
      return
    case 'ANSWER_VALIDATION':
      if (currentAttempt(round!)?.status === 'reviewing') rejectPendingReviews(ctx, 'timeout', at)
      else afterValidation(ctx, at)
      return
    case 'TRACK_REVEAL':
      // Open answer votes are decided first and shown briefly (D-024).
      if (!closeOpenVotesAtDeadline(ctx, at)) enterRoundComplete(ctx, at)
      return
    case 'ROUND_COMPLETE':
      advanceAfterRound(ctx, at)
      return
    default:
      s.deadline = null
  }
}
