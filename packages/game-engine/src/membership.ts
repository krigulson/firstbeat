/**
 * Consequences of membership and connection changes (docs/GAME_STATE_MACHINE.md §7):
 * leaving / kicks, disconnects, reconnects, host migration and playback-controller changes.
 */
import type { Ctx } from './context'
import { emit, emitEvent } from './context'
import type { EngineState } from './model'
import { roundRobinAfter } from './dj-rotation'
import { controllerConnected, controllerKey, freezePlayingPhase, issuePrepare } from './playback'
import { findPlayer, hostCandidate, playersBySeat, setHost } from './players'
import {
  abortRoom,
  currentAttempt,
  enterPreparing,
  enterRecovering,
  enterReveal,
  rejectPendingReviews,
  replaceDj,
  rotationPlayers,
  submitAttempt,
} from './round-flow'
import { resolveRecovery } from './suspension'
import { PLAYBACK_CRITICAL_PHASES, isOneOf, isRoundPhase } from './transitions'

/** Phases between the buzz and the end of validation, where a background re-prepare is useful. */
const ANSWER_PHASES = ['BUZZ_LOCKED', 'ANSWERING', 'ANSWER_VALIDATION'] as const

/**
 * Disconnected spectator records kept for the host's device picker (besides the designated demo
 * controller, which is never pruned). Older disconnected records are dropped.
 */
export const MAX_DISCONNECTED_SPECTATORS = 4

/** True while a round with a selected, not yet revealed track is in progress. */
function trackInPlay(ctx: Ctx): boolean {
  const s = ctx.s
  return !!s.round?.track && !s.round.reveal && isRoundPhase(s.phase)
}

/**
 * Reacts to a change of the playback controller (new designated device, host migration with a
 * host-following controller, removal). The new device does not have the clip prepared.
 */
export function onControllerChanged(ctx: Ctx, at: number): void {
  const s = ctx.s
  if (!trackInPlay(ctx)) return
  const suspension = s.suspension
  if (suspension?.kind === 'RECOVERING') {
    if (suspension.reason !== 'server_restart' && isOneOf(s.phase, PLAYBACK_CRITICAL_PHASES)) {
      resolveRecovery(ctx, at)
    }
    return
  }
  if (suspension?.kind === 'PAUSED') {
    if (controllerConnected(s)) issuePrepare(ctx, at)
    return
  }
  switch (s.phase) {
    case 'PREPARING_PLAYBACK':
      enterPreparing(ctx, at)
      return
    case 'COUNTDOWN':
    case 'LISTENING':
      freezePlayingPhase(ctx, at)
      enterPreparing(ctx, at)
      return
    case 'BUZZ_LOCKED':
    case 'ANSWERING':
    case 'ANSWER_VALIDATION':
      if (controllerConnected(s)) issuePrepare(ctx, at)
      return
    default:
      // STEAL continues silently; later phases need no audio.
      return
  }
}

export function onParticipantDisconnected(ctx: Ctx, id: string, at: number): void {
  const s = ctx.s
  const round = s.round
  if (!round || !isRoundPhase(s.phase)) return
  if (controllerKey(s) === id) {
    if (round.playback.preparedFor === id) round.playback.preparedFor = null
    if (!s.suspension && round.track && isOneOf(s.phase, PLAYBACK_CRITICAL_PHASES)) {
      enterRecovering(ctx, s.settings.playbackMode === 'manual' ? 'dj_lost' : 'playback_controller_lost', at)
    }
  }
  // An absent DJ cannot review: ambiguous answers are rejected right away.
  if (round.djId === id && s.phase === 'ANSWER_VALIDATION') {
    const attempt = currentAttempt(round)
    if (attempt?.status === 'reviewing') rejectPendingReviews(ctx, 'dj_absent', at)
  }
}

export function onParticipantReconnected(ctx: Ctx, id: string, at: number): void {
  const s = ctx.s
  const round = s.round
  if (!round || !trackInPlay(ctx) || controllerKey(s) !== id) return
  const suspension = s.suspension
  if (
    suspension?.kind === 'RECOVERING' &&
    (suspension.reason === 'playback_controller_lost' || suspension.reason === 'dj_lost')
  ) {
    resolveRecovery(ctx, at)
    return
  }
  if (round.playback.preparedFor === id) return
  // The device may have reloaded: prepare again in the background so a later resume works.
  if (suspension?.kind === 'PAUSED' || (!suspension && isOneOf(s.phase, ANSWER_PHASES))) issuePrepare(ctx, at)
}

/** DJ removed from the room mid-round. */
function onDjRemoved(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  if (round.reveal || s.phase === 'TRACK_REVEAL' || s.phase === 'ROUND_COMPLETE') return
  if (round.track) {
    enterReveal(ctx, 'skipped', at)
    return
  }
  const nextId = roundRobinAfter(rotationPlayers(s), round.djSeat, null)
  const next = (nextId ? findPlayer(s, nextId) : undefined) ?? playersBySeat(s)[0]
  if (next) replaceDj(ctx, next, at, true)
}

/** PLAYER_LEAVE / KICK. */
export function removePlayer(ctx: Ctx, playerId: string, reason: 'left' | 'kicked', at: number): void {
  const s = ctx.s
  const keyBefore = controllerKey(s)
  const round = s.round
  const inRound = !!round && isRoundPhase(s.phase)
  const wasDj = inRound && round.djId === playerId
  const attempt = round ? currentAttempt(round) : null
  const ownAttempt = inRound && !!attempt && attempt.playerId === playerId
  const wasAnswering = ownAttempt && (attempt.status === 'locked' || attempt.status === 'answering')
  const wasReviewing = ownAttempt && attempt.status === 'reviewing'

  s.players = s.players.filter((p) => p.id !== playerId)
  emit(ctx, { type: 'PARTICIPANT_REMOVED', playerId, reason, participantKind: 'player' })
  emitEvent(ctx, { type: 'player_left', playerId, reason })
  if (s.players.length === 0) {
    abortRoom(ctx, at)
    return
  }
  if (s.playbackControllerId === playerId) s.playbackControllerId = null
  if (s.hostId === playerId) setHost(ctx, hostCandidate(s, null)!.id)
  delete s.previousRanks[playerId]

  if (wasDj) {
    onDjRemoved(ctx, at)
    return
  }
  // Their attempt is submitted empty (the round goes on without them).
  if (wasAnswering) submitAttempt(ctx, {}, at)
  // Pending DJ reviews of their answer are closed (rejected); nothing is awarded to a non-member,
  // so the criteria stay open for steals.
  if (wasReviewing) rejectPendingReviews(ctx, 'player_left', at)
  if (controllerKey(s) !== keyBefore) onControllerChanged(ctx, at)
}

/** SPECTATOR_LEAVE / KICK_SPECTATOR: removes the record; a demo controller reverts to the host. */
export function removeSpectator(ctx: Ctx, spectatorId: string, reason: 'left' | 'kicked', at: number): void {
  const s = ctx.s
  const keyBefore = controllerKey(s)
  s.spectators = s.spectators.filter((sp) => sp.id !== spectatorId)
  if (s.playbackControllerId === spectatorId) s.playbackControllerId = null
  emit(ctx, { type: 'PARTICIPANT_REMOVED', playerId: spectatorId, reason, participantKind: 'spectator' })
  if (controllerKey(s) !== keyBefore) onControllerChanged(ctx, at)
}

/**
 * Keeps every connected spectator, the designated demo controller and the
 * MAX_DISCONNECTED_SPECTATORS most recently disconnected ones (list order is preserved).
 */
export function pruneSpectators(s: EngineState): void {
  const disconnected = s.spectators
    .map((sp, index) => ({ sp, index }))
    .filter(({ sp }) => !sp.connected && sp.id !== s.playbackControllerId)
  if (disconnected.length <= MAX_DISCONNECTED_SPECTATORS) return
  disconnected.sort((a, b) => (b.sp.disconnectedAt ?? 0) - (a.sp.disconnectedAt ?? 0) || b.index - a.index)
  const drop = new Set(disconnected.slice(MAX_DISCONNECTED_SPECTATORS).map(({ sp }) => sp.id))
  s.spectators = s.spectators.filter((sp) => !drop.has(sp.id))
}

/** Host disconnected for hostDisconnectGraceMs → lowest-seat connected player becomes host. */
export function migrateHost(ctx: Ctx, at: number): void {
  const s = ctx.s
  const candidate = playersBySeat(s).find((p) => p.connected && p.id !== s.hostId)
  if (!candidate) return
  const keyBefore = controllerKey(s)
  setHost(ctx, candidate.id)
  if (controllerKey(s) !== keyBefore) onControllerChanged(ctx, at)
}
