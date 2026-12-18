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
 *
 * Handlers whose command turns out to change nothing set `ctx.noop` (no version bump).
 */
import { AUTO_DJ_ID,
  MAX_PLAYERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  applySettingsPatch,
  type StartBlocker,
} from '@firstbeat/shared'
import { decideBuzz, type Rejection } from './buzz'
import type { EngineCommand } from './contract'
import type { Ctx } from './context'
import { emitEvent, fail, publicPhase } from './context'
import {
  onControllerChanged,
  onParticipantDisconnected,
  onParticipantReconnected,
  pruneSpectators,
  removePlayer,
  removeSpectator,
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
import { castVote, disputeAnswer } from './votes'
import { startBlockers } from './views'

export type { Rejection }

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
        streak: 0,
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
      if (player.connected === cmd.connected) {
        ctx.noop = true
        return
      }
      player.connected = cmd.connected
      player.disconnectedAt = cmd.connected ? null : now
      if (cmd.connected) onParticipantReconnected(ctx, player.id, now)
      else onParticipantDisconnected(ctx, player.id, now)
      return
    }
    case 'PLAYER_UPDATE_PROFILE': {
      const player = requirePlayer(s, cmd.playerId)
      requirePhase(ctx, cmd.type)
      if (player.name === cmd.name && JSON.stringify(player.avatar) === JSON.stringify(cmd.avatar)) {
        ctx.noop = true
        return
      }
      player.name = cmd.name
      player.avatar = { ...cmd.avatar }
      return
    }
    case 'PLAYER_LATENCY': {
      const player = requirePlayer(s, cmd.playerId)
      requirePhase(ctx, cmd.type)
      if (!Number.isFinite(cmd.latencyMs) || cmd.latencyMs < 0) fail('INVALID_PAYLOAD', 'latencyMs')
      const latencyMs = Math.round(cmd.latencyMs)
      if (player.latencyMs === latencyMs) ctx.noop = true
      player.latencyMs = latencyMs
      return
    }
    case 'SPECTATOR_CONNECTION': {
      requirePhase(ctx, cmd.type)
      if (findPlayer(s, cmd.spectatorId)) fail('INVALID_PAYLOAD', 'Id belongs to a player')
      const spectator = s.spectators.find((sp) => sp.id === cmd.spectatorId)
      if (!spectator) {
        if (!cmd.connected) {
          ctx.noop = true
          return
        }
        if (s.spectators.filter((sp) => sp.connected).length >= MAX_SPECTATORS_PER_ROOM) fail('ROOM_FULL')
        s.spectators.push({ id: cmd.spectatorId, connected: true, disconnectedAt: null })
        return
      }
      if (spectator.connected === cmd.connected) {
        ctx.noop = true
        return
      }
      if (cmd.connected && s.spectators.filter((sp) => sp.connected).length >= MAX_SPECTATORS_PER_ROOM) {
        fail('ROOM_FULL')
      }
      spectator.connected = cmd.connected
      spectator.disconnectedAt = cmd.connected ? null : now
      if (cmd.connected) onParticipantReconnected(ctx, spectator.id, now)
      else onParticipantDisconnected(ctx, spectator.id, now)
      // Disconnected records must not accumulate (connect/leave cycles).
      pruneSpectators(s)
      return
    }
    case 'SPECTATOR_LEAVE': {
      requirePhase(ctx, cmd.type)
      if (findPlayer(s, cmd.spectatorId)) fail('INVALID_PAYLOAD', 'Id belongs to a player')
      if (!s.spectators.some((sp) => sp.id === cmd.spectatorId)) {
        ctx.noop = true
        return
      }
      removeSpectator(ctx, cmd.spectatorId, 'left', now)
      return
    }
    case 'KICK_SPECTATOR': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      if (!s.spectators.some((sp) => sp.id === cmd.spectatorId)) fail('PLAYER_NOT_FOUND', 'Unknown spectator')
      removeSpectator(ctx, cmd.spectatorId, 'kicked', now)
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
      if (target.id === s.hostId) {
        ctx.noop = true
        return
      }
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
      if (JSON.stringify(next) === JSON.stringify(s.settings)) ctx.noop = true
      s.settings = next
      return
    }
    case 'UPDATE_LIVE_SETTINGS': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      const currentRound = s.round?.number ?? 0
      if (cmd.patch.rounds != null && cmd.patch.rounds < Math.max(1, currentRound))
        fail('INVALID_SETTINGS', 'Rounds cannot go below the current round')
      const next = applySettingsPatch(s.settings, cmd.patch)
      if (!next) fail('INVALID_SETTINGS')
      if (JSON.stringify(next) === JSON.stringify(s.settings)) ctx.noop = true
      s.settings = next
      return
    }
    case 'SET_TRACK_FACT': {
      requirePhase(ctx, cmd.type)
      const round = s.round
      if (!round || round.number !== cmd.roundNumber || !round.track) fail('STALE', 'Round mismatch')
      round.fact = cmd.fact
      if (round.reveal) round.reveal.fact = cmd.fact
      return
    }
    case 'SET_ANSWER_OPTIONS': {
      requirePhase(ctx, cmd.type)
      const round = s.round
      if (!round || round.number !== cmd.roundNumber || !round.track) fail('STALE', 'Round mismatch')
      round.answerOptions = {
        ...(cmd.options.title?.length ? { title: [...cmd.options.title] } : {}),
        ...(cmd.options.artist?.length ? { artist: [...cmd.options.artist] } : {}),
      }
      return
    }
    case 'VOTE_ANSWER':
      requirePlayer(s, cmd.by)
      requirePhase(ctx, cmd.type)
      castVote(ctx, cmd.by, cmd.voteId, cmd.accept, now)
      return
    case 'DISPUTE_ANSWER':
      requirePlayer(s, cmd.by)
      requirePhase(ctx, cmd.type)
      disputeAnswer(ctx, cmd.by, cmd.attemptId, cmd.criterion, now)
      return
    case 'SET_PLAYBACK_CONTROLLER': {
      requireHost(s, cmd.by)
      requirePhase(ctx, cmd.type)
      if (!participantExists(s, cmd.participantId)) fail('PLAYER_NOT_FOUND', 'Unknown participant')
      if (s.playbackControllerId === cmd.participantId) {
        ctx.noop = true
        return
      }
      const keyBefore = controllerKey(s)
      s.playbackControllerId = cmd.participantId
      if (controllerKey(s) !== keyBefore) onControllerChanged(ctx, now)
      return
    }
    case 'PROVIDER_STATUS':
      requirePhase(ctx, cmd.type)
      if (s.providerStatus === cmd.status) ctx.noop = true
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
      if (bySystem) {
        // The server only skips in answer to REQUEST_AUTO_TRACK, echoing its requestId; anything
        // else (another round, an earlier game, an already answered request) is stale.
        const round = s.round
        if (!round?.awaitingAutoTrack || cmd.requestId == null || cmd.requestId !== round.autoTrackRequestId) {
          fail('STALE', 'No matching automatic-track request')
        }
        if (s.suspension) {
          // Applied when the suspension ends.
          round.pendingAutoReply = { kind: 'skip' }
          round.autoTrackRequestId = null
          return
        }
      }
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
      // Correlated by requestId (round numbers restart every game). Without one, the round check is all.
      if (cmd.requestId != null && cmd.requestId !== round.suggestionsRequestId) fail('STALE', 'Unknown request')
      requirePhase(ctx, cmd.type)
      if (round.track || (s.phase !== 'DJ_SELECTION' && s.phase !== 'TRACK_SELECTION')) {
        fail('INVALID_PHASE', 'The track is already selected')
      }
      storeSuggestions(ctx, cmd.tracks, cmd.status, now)
      return
    }
    case 'SELECT_TRACK': {
      // Auto DJ: only the server's answer to REQUEST_AUTO_TRACK may act as the virtual DJ (the
      // server sets `by` itself, clients cannot choose it).
      if (cmd.by !== AUTO_DJ_ID || cmd.requestId == null) requirePlayer(s, cmd.by)
      const round = s.round
      const reply = cmd.requestId != null
      if (reply) {
        // The server's answer to REQUEST_AUTO_TRACK: must match the pending request.
        if (!round || !isRoundPhase(s.phase) || !round.awaitingAutoTrack || round.autoTrackRequestId !== cmd.requestId) {
          fail('STALE', 'No matching automatic-track request')
        }
        if (round.number !== cmd.roundNumber) fail('STALE', 'Round mismatch')
        if (round.djId !== cmd.by) fail('NOT_DJ')
        requirePhase(ctx, cmd.type)
        if (s.phase !== 'TRACK_SELECTION' || round.track) fail('INVALID_PHASE', 'The track is already selected')
      } else {
        if (!round || !isRoundPhase(s.phase) || round.djId !== cmd.by) fail('NOT_DJ')
        if (round.number !== cmd.roundNumber) fail('STALE', 'Round mismatch')
        requirePhase(ctx, cmd.type)
        // The DJ picks only while TRACK_SELECTION is running (not while suspended).
        if (publicPhase(s) !== 'TRACK_SELECTION') fail('INVALID_PHASE', `SELECT_TRACK is not allowed in ${publicPhase(s)}`)
      }
      if (playedTrackIds(s).includes(cmd.track.id)) fail('TRACK_ALREADY_PLAYED')
      if (!cmd.track.id || !trackPlayable(s.settings, cmd.track)) fail('TRACK_NOT_AVAILABLE')
      if (reply && s.suspension) {
        // Stored and applied when the suspension ends (RESUME).
        round.pendingAutoReply = { kind: 'track', track: JSON.parse(JSON.stringify(cmd.track)) as typeof cmd.track }
        round.autoTrackRequestId = null
        return
      }
      selectTrack(ctx, cmd.track, round.awaitingAutoTrack, now)
      return
    }
    case 'BUZZ': {
      const decision = decideBuzz(s, cmd, now)
      switch (decision.kind) {
        case 'reject':
          fail(decision.rejection.code, decision.rejection.message)
          break
        case 'won':
          ctx.noop = true
          ctx.outcome = { buzz: { accepted: true, winnerId: decision.winnerId } }
          return
        case 'record':
          s.round!.buzzer = decision.buzzer
          return { reject: decision.rejection }
        case 'accept': {
          s.round!.buzzer = decision.buzzer
          acceptBuzz(ctx, cmd.playerId, cmd.buzzId, decision.outcome, now)
          ctx.outcome = { buzz: { accepted: true, winnerId: cmd.playerId } }
          return
        }
      }
      return
    }
    case 'SUBMIT_ANSWER': {
      requirePlayer(s, cmd.playerId)
      const round = s.round
      if (round?.attempts.some((a) => a.attemptId === cmd.attemptId && a.playerId === cmd.playerId && a.submittedAt != null)) {
        fail('ALREADY_SUBMITTED', 'Answer already submitted')
      }
      requirePhase(ctx, cmd.type)
      const attempt = round ? currentAttempt(round) : null
      if (!attempt || attempt.playerId !== cmd.playerId) fail('NOT_ELIGIBLE', 'Not the answering player')
      if (attempt.attemptId !== cmd.attemptId) fail('STALE', 'Unknown attempt')
      // Boundary: a submission AT the deadline is accepted (inclusive); servers pre-tick only
      // deadlines strictly before `now` so it is not lost to the timeout first.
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

