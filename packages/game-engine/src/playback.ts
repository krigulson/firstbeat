/**
 * Playback controller resolution and PLAYBACK effects.
 *
 * Controller per mode:
 *  - demo    → the designated participant (player or spectator); default: the host
 *  - manual  → the round's DJ (a human plays the real track)
 *  - spotify → the server (API-driven)
 */
import { closeWindow } from '@firstbeat/buzzer-engine'
import type { PlaybackStatus } from '@firstbeat/shared'
import type { EngineEffect, PlaybackRequest } from './contract'
import type { Ctx } from './context'
import { emit } from './context'
import type { EngineState, ResumePoint, RoundPlayback, RoundState } from './model'
import { isParticipantConnected } from './players'

export const SERVER_CONTROLLER = 'server'

type PlaybackTarget = Extract<EngineEffect, { type: 'PLAYBACK' }>['target']

/** Controller key: a participant id, or 'server'. Null when there is none (manual mode, no round). */
export function controllerKey(s: EngineState): string | null {
  switch (s.settings.playbackMode) {
    case 'demo':
      return s.playbackControllerId ?? s.hostId
    case 'manual':
      return s.round?.djId ?? null
    case 'spotify':
      return SERVER_CONTROLLER
  }
}

export function controllerConnected(s: EngineState): boolean {
  const key = controllerKey(s)
  if (key == null) return false
  if (key === SERVER_CONTROLLER && s.settings.playbackMode === 'spotify') return true
  return isParticipantConnected(s, key)
}

/** The controller has the current clip prepared and is reachable. */
export function controllerReady(s: EngineState): boolean {
  const key = controllerKey(s)
  return key != null && s.round?.playback.preparedFor === key && controllerConnected(s)
}

export function isRealAudio(s: EngineState): boolean {
  return s.settings.playbackMode !== 'demo'
}

function targetFor(key: string, s: EngineState): PlaybackTarget {
  return key === SERVER_CONTROLLER && s.settings.playbackMode === 'spotify'
    ? { kind: 'server' }
    : { kind: 'participant', id: key }
}

export function newPlayback(at: number): RoundPlayback {
  return {
    status: 'idle',
    positionMs: 0,
    updatedAt: at,
    errorCode: null,
    commands: [],
    prepareCommandId: null,
    playCommandId: null,
    preparedFor: null,
    anchor: null,
    pausedAtClipMs: 0,
    playStartDeadline: null,
  }
}

export function clipDurationMs(s: EngineState, round: RoundState): number {
  return round.clip?.durationMs ?? s.settings.clipDurationSec * 1000
}

/** Clip position at `at` (clamped to the clip). */
export function clipPositionAt(s: EngineState, round: RoundState, at: number): number {
  const clipMs = clipDurationMs(s, round)
  const anchor = round.playback.anchor
  if (!anchor) return Math.min(clipMs, Math.max(0, round.playback.pausedAtClipMs))
  const pos = anchor.fromClipMs + Math.max(0, at - anchor.startedAt)
  return Math.min(clipMs, Math.max(0, pos))
}

function setStatus(playback: RoundPlayback, status: PlaybackStatus, positionMs: number, at: number): void {
  playback.status = status
  playback.positionMs = positionMs
  playback.updatedAt = at
}

type RequestBody =
  | { action: 'prepare' }
  | { action: 'play' | 'resume'; atServerTime: number; fromClipMs: number }
  | { action: 'pause' | 'stop' }

/** Emits a PLAYBACK effect to the current controller and records the command. */
export function issuePlayback(ctx: Ctx, body: RequestBody, at: number): string | null {
  const s = ctx.s
  const round = s.round
  const key = controllerKey(s)
  if (!round || key == null) return null
  const commandId = ctx.deps.newId()
  let request: PlaybackRequest
  if (body.action === 'prepare') {
    if (!round.track || !round.clip) throw new Error('prepare without a track')
    request = { commandId, roundNumber: round.number, action: 'prepare', track: round.track, clip: round.clip }
  } else if (body.action === 'play' || body.action === 'resume') {
    request = {
      commandId,
      roundNumber: round.number,
      action: body.action,
      atServerTime: body.atServerTime,
      fromClipMs: body.fromClipMs,
    }
  } else {
    request = { commandId, roundNumber: round.number, action: body.action }
  }
  round.playback.commands.push({ commandId, action: body.action, issuedAt: at, target: key, reports: [] })
  emit(ctx, { type: 'PLAYBACK', target: targetFor(key, s), request })
  return commandId
}

/** Issues a prepare for the current clip; `ready` must come back for the returned command. */
export function issuePrepare(ctx: Ctx, at: number): void {
  const round = ctx.s.round!
  round.playback.preparedFor = null
  round.playback.prepareCommandId = issuePlayback(ctx, { action: 'prepare' }, at)
}

/**
 * Stops the clip timeline at `at` (buzz, pause, fault). Emits PLAYBACK pause when audio was
 * playing or scheduled.
 */
export function pausePlayback(ctx: Ctx, at: number): number {
  const s = ctx.s
  const round = s.round!
  const pos = clipPositionAt(s, round, at)
  if (round.playback.anchor) {
    issuePlayback(ctx, { action: 'pause' }, at)
    setStatus(round.playback, 'paused', pos, at)
  }
  round.playback.anchor = null
  round.playback.pausedAtClipMs = pos
  round.playback.playStartDeadline = null
  return pos
}

/** Emits PLAYBACK stop if anything was ever sent to a controller this round. */
export function stopPlayback(ctx: Ctx, at: number): void {
  const round = ctx.s.round
  if (!round) return
  if (round.playback.commands.length > 0) {
    issuePlayback(ctx, { action: 'stop' }, at)
    setStatus(round.playback, 'stopped', clipPositionAt(ctx.s, round, at), at)
  }
  round.playback.anchor = null
  round.playback.playStartDeadline = null
}

/**
 * Freezes COUNTDOWN / LISTENING / STEAL: closes the buzz window, pauses audio and records where to
 * continue (`round.resumePoint`). For COUNTDOWN the existing resume point (if the countdown was a
 * re-entry) is kept; otherwise the round later starts a fresh LISTENING.
 */
export function freezePlayingPhase(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  if (s.phase === 'LISTENING' || s.phase === 'STEAL') {
    const window = round.buzzer.window
    const clipMs = clipDurationMs(s, round)
    const wasPlaying = round.playback.anchor != null && clipPositionAt(s, round, at) < clipMs
    const point: ResumePoint = {
      phase: s.phase,
      windowRemainingMs: window ? Math.max(0, window.closesAt - at) : 0,
      fromClipMs: clipPositionAt(s, round, at),
      wasPlaying,
      elapsedOpenMs: round.windowElapsedBeforeMs + (window ? Math.max(0, at - window.opensAt) : 0),
      eligiblePlayerIds: window ? [...window.eligiblePlayerIds] : [],
    }
    round.resumePoint = point
    round.buzzer = closeWindow(round.buzzer, at)
  }
  pausePlayback(ctx, at)
  s.deadline = null
}

/** Public timeline while audio plays: clients extrapolate `positionMs + (serverNow - updatedAt)`. */
export function markPlaying(round: RoundState): void {
  const anchor = round.playback.anchor
  if (!anchor) return
  setStatus(round.playback, 'playing', anchor.fromClipMs, anchor.startedAt)
}

export function markStatus(round: RoundState, status: PlaybackStatus, positionMs: number, at: number): void {
  setStatus(round.playback, status, positionMs, at)
}
