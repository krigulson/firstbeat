/**
 * PLAYBACK_REPORT handling. Only reports for the latest prepare / play command act on the round;
 * reports for superseded commands are acknowledged and ignored.
 */
import type { EngineCommand } from './contract'
import type { Ctx } from './context'
import type { PlaybackCommandRecord } from './model'
import { markPlaying, markStatus } from './playback'
import { enterCountdown, enterRecovering } from './round-flow'

type Report = Extract<EngineCommand, { type: 'PLAYBACK_REPORT' }>

export function handlePlaybackReport(ctx: Ctx, command: PlaybackCommandRecord, report: Report, now: number): void {
  const s = ctx.s
  const round = s.round!
  const playback = round.playback
  const suspension = s.suspension

  if (command.action === 'prepare') {
    if (command.commandId !== playback.prepareCommandId) {
      ctx.noop = true // superseded command: acknowledged, nothing changes
      return
    }
    command.reports.push(report.status)
    if (report.status === 'ready') {
      playback.preparedFor = report.from
      const waiting = s.phase === 'PREPARING_PLAYBACK'
      const recoverable =
        suspension?.kind === 'RECOVERING' && suspension.reason !== 'server_restart' && waiting
      if ((!suspension && waiting) || recoverable) {
        // The buzzer opens only after this report (COUNTDOWN → LISTENING).
        enterCountdown(ctx, now)
      }
      return
    }
    if (report.status === 'error') {
      playback.preparedFor = null
      playback.errorCode = report.errorCode ?? 'prepare_failed'
      if (!suspension && s.phase === 'PREPARING_PLAYBACK') {
        markStatus(round, 'error', playback.positionMs, now)
        enterRecovering(ctx, 'playback_error', now)
      }
    }
    return
  }

  if (command.action === 'play' || command.action === 'resume') {
    if (command.commandId !== playback.playCommandId) {
      ctx.noop = true // superseded command: acknowledged, nothing changes
      return
    }
    command.reports.push(report.status)
    if (report.status === 'playing') {
      playback.playStartDeadline = null
      if (playback.anchor && playback.anchor.startedAt <= now) markPlaying(round)
      return
    }
    if (report.status === 'error') {
      playback.errorCode = report.errorCode ?? 'play_failed'
      playback.playStartDeadline = null
      if (!suspension && (s.phase === 'COUNTDOWN' || s.phase === 'LISTENING')) {
        enterRecovering(ctx, 'playback_error', now)
        markStatus(round, 'error', playback.pausedAtClipMs, now)
      } else if (playback.anchor) {
        markStatus(round, 'error', playback.positionMs, now)
      }
    }
    return
  }

  // pause / stop acknowledgements are informational.
  command.reports.push(report.status)
}
