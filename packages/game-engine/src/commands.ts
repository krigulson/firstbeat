/**
 * Command validation and dispatch (docs/GAME_STATE_MACHINE.md §3).
 *
 * Validation order: membership → permission → round → phase → eligibility → duplicates. Handlers
 * validate completely before mutating; in addition the facade runs every command on a draft copy,
 * so a rejected command can never leave a partial change behind.
 *
 * Refinement: for BUZZ and SUBMIT_ANSWER an already processed buzzId / attemptId is recognised
 * right after the membership check, so a client retry gets the same answer even after the phase
 * moved on (an accepted buzz is acknowledged again instead of INVALID_PHASE).
 */
import { findOutcome, pressBuzzer, type BuzzOutcome } from '@firstbeat/buzzer-engine'
import {
  MAX_PLAYERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  applySettingsPatch,
  type ErrorCode,
  type StartBlocker,
} from '@firstbeat/shared'
import type { EngineCommand } from './contract'
import type { Ctx } from './context'
import { emitEvent, fail, publicPhase } from './context'
import {
  onControllerChanged,
  onParticipantDisconnected,
  onParticipantReconnected,
  removePlayer,
} from './membership'
import { controllerKey } from './playback'
import { handlePlaybackReport } from './reports'
import { findPlayer, participantExists, requireHost, requirePlayer, setHost } from './players'
import { recoverAfterRestart } from './recovery'
import {
  acceptBuzz,
  currentAttempt,
  decideReview,
  enterGameComplete,
  playedTrackIds,
  returnToLobby,
  skipRound,
  startGame,
  storeSuggestions,
  selectTrack,
  submitAttempt,
  trackPlayable,
} from './round-flow'
import { pauseGame, resumeFromPause, resumeFromRecovery } from './suspension'
import { COMMAND_PHASES, SKIPPABLE_PHASES, isOneOf, isRoundPhase, type CommandType } from './transitions'
import { startBlockers } from './views'

export interface Rejection {
  code: ErrorCode
  message?: string
}

/**
 * `reject` = the command is refused but its bookkeeping (the buzzer's idempotency / rate-limit
 * ledger) is kept. Such a rejection never changes observable state or the version.
 */
export type DispatchOutcome = { reject: Rejection } | undefined

function requirePhase(ctx: Ctx, type: CommandType): void {
  const phase = publicPhase(ctx.s)
  if (!COMMAND_PHASES[type].includes(phase)) fail('INVALID_PHASE', `${type} is not allowed in ${phase}`)
}

const SYSTEM = 'system'

function blockerError(blockers: readonly StartBlocker[]): never {
  const first = blockers[0]!
  if (first === 'GAME_IN_PROGRESS' || first === 'NOT_ENOUGH_PLAYERS') fail(first)
  fail('PROVIDER_UNAVAILABLE', first)
}

function buzzRejection(outcome: Extract<BuzzOutcome, { accepted: false }>): Rejection {
  switch (outcome.reason) {
    case 'LOCKED':
      return { code: 'BUZZER_LOCKED', message: outcome.winnerId ? `winner:${outcome.winnerId}` : undefined }
    case 'NOT_ELIGIBLE':
      return { code: 'NOT_ELIGIBLE' }
    case 'RATE_LIMITED':
      return { code: 'RATE_LIMITED' }
    default:
      return { code: 'BUZZER_CLOSED', message: outcome.reason }
  }
}

export function dispatch(ctx: Ctx, cmd: EngineCommand, now: number): DispatchOutcome {
  const s = ctx.s
  if (s.phase === 'ABORTED') fail('ROOM_CLOSED')

  switch (cmd.type) {
    // ───────────── membership ─────────────
    case 'PLAYER_JOIN': {
      requirePhase(ctx, cmd.type)
      if (findPlayer(s, cmd.player.id)) fail('DUPLICATE', 'Player already in the room')
      if (s.players.length >= MAX_PLAYERS_PER_ROOM) fail('ROOM_FULL')
      s.players.push({
        id: cmd.player.id,
        name: cmd.player.name,
        avatar: { ...cmd.player.avatar },
        seat: s.nextSeat++,
        connected: true,
        disconnectedAt: null,
        score: 0,
        latencyMs: null,
        joinedAt: now,
      })
      emitEvent(ctx, { type: 'player_joined', playerId: cmd.player.id })
      return
    }
    case 'PLAYER_LEAVE':
      requirePlayer(s, cmd.playerId)
      requirePhase(ctx, cmd.type)
      removePlayer(ctx, cmd.playerId, 'left', now)
      return
    case 'PLAYER_CONNECTION': {
      const player = requirePlayer(s, cmd.playerId)
      requirePhase(ctx, cmd.type)
      if (player.connected === cmd.connected) return
      player.connected = cmd.connected
      player.disconnectedAt = cmd.connected ? null : now
      if (cmd.connected) onParticipantReconnected(ctx, player.id, now)
      else onParticipantDisconnected(ctx, player.id, now)
      return
    }
    case 'PLAYER_UPDATE_PROFILE': {
      const player = requirePlayer(s, cmd.playerId)
      requirePhase(ctx, cmd.type)
      player.name = cmd.name
      player.avatar = { ...cmd.avatar }
      return
    }
    case 'PLAYER_LATENCY': {
      const player = requirePlayer(s, cmd.playerId)
      requirePhase(ctx, cmd.type)
      if (!Number.isFinite(cmd.latencyMs) || cmd.latencyMs < 0) fail('INVALID_PAYLOAD', 'latencyMs')
      player.latencyMs = Math.round(cmd.latencyMs)
      return
    }
    case 'SPECTATOR_CONNECTION': {
      requirePhase(ctx, cmd.type)
      if (findPlayer(s, cmd.spectatorId)) fail('INVALID_PAYLOAD', 'Id belongs to a player')
      const spectator = s.spectators.find((sp) => sp.id === cmd.spectatorId)
      if (!spectator) {
        if (!cmd.connected) return
        if (s.spectators.filter((sp) => sp.connected).length >= MAX_SPECTATORS_PER_ROOM) fail('ROOM_FULL')
        s.spectators.push({ id: cmd.spectatorId, connected: true, disconnectedAt: null })
        return
      }
      if (spectator.connected === cmd.connected) return
      if (cmd.connected && s.spectators.filter((sp) => sp.connected).length >= MAX_SPECTATORS_PER_ROOM) {
        fail('ROOM_FULL')
      }
      spectator.connected = cmd.connected
      spectator.disconnectedAt = cmd.connected ? null : now
      if (cmd.connected) onParticipantReconnected(ctx, spectator.id, now)
      else onParticipantDisconnected(ctx, spectator.id, now)
      return
    }
    case 'KICK': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      requirePlayer(s, cmd.playerId)
      if (cmd.playerId === cmd.by) fail('INVALID_PAYLOAD', 'The host cannot kick themselves')
      removePlayer(ctx, cmd.playerId, 'kicked', now)
      return
    }
    case 'TRANSFER_HOST': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      const target = requirePlayer(s, cmd.playerId)
      if (target.id === s.hostId) return
      if (!target.connected) fail('NOT_ELIGIBLE', 'The new host must be connected')
      const keyBefore = controllerKey(s)
      setHost(ctx, target.id)
      if (controllerKey(s) !== keyBefore) onControllerChanged(ctx, now)
      return
    }

    // ───────────── lobby / host controls ─────────────
    case 'UPDATE_SETTINGS': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      const next = applySettingsPatch(s.settings, cmd.patch)
      if (!next) fail('INVALID_SETTINGS')
      s.settings = next
      return
    }
    case 'SET_PLAYBACK_CONTROLLER': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      if (!participantExists(s, cmd.participantId)) fail('PLAYER_NOT_FOUND', 'Unknown participant')
      const keyBefore = controllerKey(s)
      s.playbackControllerId = cmd.participantId
      if (controllerKey(s) !== keyBefore) onControllerChanged(ctx, now)
      return
    }
    case 'PROVIDER_STATUS':
      requirePhase(ctx, cmd.type)
      s.providerStatus = cmd.status
      return
    case 'START_GAME': {
      requireHost(s, cmd.by)
      const phase = publicPhase(s)
      if (isRoundPhase(phase) || phase === 'PAUSED' || phase === 'RECOVERING') fail('GAME_IN_PROGRESS')
      requirePhase(ctx, cmd.type)
      const blockers = startBlockers(s)
      if (blockers.length > 0) blockerError(blockers)
      startGame(ctx, now)
      return
    }
    case 'PAUSE':
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      pauseGame(ctx, now)
      return
    case 'RESUME':
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      if (publicPhase(s) === 'PAUSED') resumeFromPause(ctx, now)
      else resumeFromRecovery(ctx, now)
      return
    case 'SKIP_ROUND': {
      const bySystem = cmd.by === SYSTEM
      if (!bySystem) requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      if (!isOneOf(s.phase, SKIPPABLE_PHASES)) fail('INVALID_PHASE', `Cannot skip in ${s.phase}`)
      // The server only skips in answer to REQUEST_AUTO_TRACK; anything else is a stale request.
      if (bySystem && !s.round?.awaitingAutoTrack) fail('STALE', 'No automatic track was requested')
      const playbackFault =
        s.suspension?.kind === 'RECOVERING' &&
        (s.suspension.reason === 'playback_error' || s.suspension.reason === 'playback_controller_lost')
      skipRound(ctx, playbackFault ? 'playback_failed' : 'skipped', now)
      return
    }
    case 'END_GAME':
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      enterGameComplete(ctx, now)
      return
    case 'PLAY_AGAIN': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      const blockers = startBlockers(s).filter((b) => b !== 'GAME_IN_PROGRESS')
      if (blockers.length > 0) blockerError(blockers)
      startGame(ctx, now)
      return
    }
    case 'RETURN_TO_LOBBY':
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      returnToLobby(ctx, now)
      return

    // ───────────── round ─────────────
    case 'SET_SUGGESTIONS': {
      const round = s.round
      if (!round || round.number !== cmd.roundNumber) fail('STALE', 'Round mismatch')
      requirePhase(ctx, cmd.type)
      if (round.track || (s.phase !== 'DJ_SELECTION' && s.phase !== 'TRACK_SELECTION')) {
        fail('INVALID_PHASE', 'The track is already selected')
      }
      storeSuggestions(ctx, cmd.tracks, cmd.status, now)
      return
    }
    case 'SELECT_TRACK': {
      requirePlayer(s, cmd.by)
      const round = s.round
      if (!round || !isRoundPhase(s.phase) || round.djId !== cmd.by) fail('NOT_DJ')
      if (round.number !== cmd.roundNumber) fail('STALE', 'Round mismatch')
      requirePhase(ctx, cmd.type)
      if (playedTrackIds(s).includes(cmd.track.id)) fail('TRACK_ALREADY_PLAYED')
      if (!cmd.track.id || !trackPlayable(s.settings, cmd.track)) fail('TRACK_NOT_AVAILABLE')
      selectTrack(ctx, cmd.track, round.awaitingAutoTrack, now)
      return
    }
    case 'BUZZ': {
      const player = requirePlayer(s, cmd.playerId)
      const round = s.round
      const previous = round ? findOutcome(round.buzzer, cmd.playerId, cmd.buzzId) : null
      if (previous) return previous.accepted ? undefined : { reject: buzzRejection(previous) }
      requirePhase(ctx, cmd.type)
      if (!round) fail('INVALID_PHASE')
      if (round.djId === cmd.playerId) fail('NOT_ELIGIBLE', 'The DJ cannot buzz')
      if (!player.connected) fail('NOT_ELIGIBLE', 'Disconnected players cannot buzz')
      const result = pressBuzzer(
        round.buzzer,
        { playerId: cmd.playerId, windowId: cmd.windowId, buzzId: cmd.buzzId },
        now,
      )
      round.buzzer = result.state
      if (!result.outcome.accepted) return { reject: buzzRejection(result.outcome) }
      const phase = publicPhase(s)
      if (phase !== 'LISTENING' && phase !== 'STEAL') throw new Error(`Buzz accepted in ${phase}`)
      acceptBuzz(ctx, cmd.playerId, cmd.buzzId, result.outcome, now)
      return
    }
    case 'SUBMIT_ANSWER': {
      requirePlayer(s, cmd.playerId)
      const round = s.round
      if (round?.attempts.some((a) => a.attemptId === cmd.attemptId && a.playerId === cmd.playerId && a.submittedAt != null)) {
        fail('DUPLICATE', 'Answer already submitted')
      }
      requirePhase(ctx, cmd.type)
      const attempt = round ? currentAttempt(round) : null
      if (!attempt || attempt.playerId !== cmd.playerId) fail('NOT_ELIGIBLE', 'Not the answering player')
      if (attempt.attemptId !== cmd.attemptId) fail('STALE', 'Unknown attempt')
      if (s.deadline != null && now > s.deadline) fail('STALE', 'ANSWER_DEADLINE_PASSED')
      submitAttempt(ctx, cmd.answer, now)
      return
    }
    case 'REVIEW_DECISION': {
      requirePlayer(s, cmd.by)
      const round = s.round
      if (!round || !isRoundPhase(s.phase) || round.djId !== cmd.by) fail('NOT_DJ')
      requirePhase(ctx, cmd.type)
      const review = round.attempts.flatMap((a) => a.reviews).find((r) => r.reviewId === cmd.reviewId)
      if (!review) fail('STALE', 'Unknown review')
      if (review.decision !== null) fail('DUPLICATE', 'Review already decided')
      decideReview(ctx, review, cmd.accept, 'dj', now)
      return
    }
    case 'PLAYBACK_REPORT': {
      const key = controllerKey(s)
      if (key == null || cmd.from !== key) fail('NOT_PLAYBACK_CONTROLLER')
      const round = s.round
      if (!round || round.number !== cmd.roundNumber) fail('STALE', 'Round mismatch')
      requirePhase(ctx, cmd.type)
      const command = round.playback.commands.find((c) => c.commandId === cmd.commandId)
      if (!command) fail('STALE', 'Unknown command')
      if (command.reports.includes(cmd.status)) fail('DUPLICATE', 'Report already processed')
      handlePlaybackReport(ctx, command, cmd, now)
      return
    }

    // ───────────── recovery ─────────────
    case 'RECOVER_AFTER_RESTART':
      requirePhase(ctx, cmd.type)
      recoverAfterRestart(ctx, now)
      return
  }
}

