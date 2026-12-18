/**
 * Snapshot builders. Privacy is enforced HERE (docs/GAME_STATE_MACHINE.md §9):
 *  - the public state never contains the track (title/artist/year/ids/artwork), the clip,
 *    suggestions, answer text or pending reviews before `round.reveal` is set at TRACK_REVEAL;
 *  - DJ data goes only to the DJ, answer state only to the answering player, `myAttempts` only to
 *    their author.
 * Every builder returns fresh objects; callers may mutate them freely.
 */
import { isWindowOpen } from '@firstbeat/buzzer-engine'
import {
  MIN_PLAYERS_TO_START,
  toTrackCandidate,
  type PendingReview,
  type PrivateAnswerState,
  type CriterionId,
  type PrivateDjState,
  type PrivatePlayerState,
  type PublicAttemptResult,
  type PublicBuzzer,
  type PublicPlaybackSetup,
  type PublicRoomState,
  type PublicRound,
  type SpectatorState,
  type StartBlocker,
} from '@firstbeat/shared'
import { effectiveDeadline, publicPhase } from './context'
import type { AttemptRecord, EngineState, RoundState } from './model'
import { clipDurationMs, controllerConnected, controllerKey, isRealAudio } from './playback'
import { connectedPlayers, findPlayer, isPlayerConnected, playersBySeat } from './players'
import { offeredCriteria } from './round-flow'
import { isRoundPhase } from './transitions'
import { disputableFor } from './votes'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const ANSWERING_PHASES = new Set(['BUZZ_LOCKED', 'ANSWERING', 'ANSWER_VALIDATION'])

export function startBlockers(s: EngineState): StartBlocker[] {
  const blockers: StartBlocker[] = []
  const phase = publicPhase(s)
  if (isRoundPhase(phase) || phase === 'PAUSED' || phase === 'RECOVERING') blockers.push('GAME_IN_PROGRESS')
  if (connectedPlayers(s).length < MIN_PLAYERS_TO_START) blockers.push('NOT_ENOUGH_PLAYERS')
  if (s.settings.playbackMode === 'demo' && !controllerConnected(s)) blockers.push('PLAYBACK_CONTROLLER_MISSING')
  if (s.settings.playbackMode === 'spotify') {
    if (s.providerStatus === 'unavailable') blockers.push('PROVIDER_UNAVAILABLE')
    else if (s.providerStatus === 'not_ready') blockers.push('PLAYBACK_NOT_READY')
  }
  return blockers
}

function playbackSetup(s: EngineState): PublicPlaybackSetup {
  const mode = s.settings.playbackMode
  let controller: PublicPlaybackSetup['controller'] = null
  let status: PublicPlaybackSetup['status']
  if (mode === 'demo') {
    const key = controllerKey(s)
    const player = key ? findPlayer(s, key) : undefined
    const spectator = key ? s.spectators.find((sp) => sp.id === key) : undefined
    if (key && (player || spectator)) {
      // Spectators have no display name in the engine; clients label them (e.g. "TV").
      controller = { kind: 'participant', id: key, name: player?.name ?? '', connected: controllerConnected(s) }
    }
    status = controllerConnected(s) ? 'ready' : 'not_ready'
  } else if (mode === 'manual') {
    controller = { kind: 'dj' }
    status = 'ready'
  } else {
    controller = { kind: 'server' }
    status = s.providerStatus
  }
  return { mode, controller, status, isRealAudio: isRealAudio(s) }
}

function publicBuzzer(s: EngineState, round: RoundState, now: number): PublicBuzzer {
  const window = round.buzzer.window
  const inBuzzPhase = !s.suspension && (s.phase === 'LISTENING' || s.phase === 'STEAL')
  if (!window || !inBuzzPhase || !isWindowOpen(round.buzzer, now)) {
    return { open: false, windowId: null, eligiblePlayerIds: [], closesAt: null }
  }
  return {
    open: true,
    windowId: window.id,
    eligiblePlayerIds: window.eligiblePlayerIds.filter((id) => isPlayerConnected(s, id)),
    closesAt: window.closesAt,
  }
}

function publicAttempt(a: AttemptRecord): PublicAttemptResult {
  const resolved = a.status === 'resolved'
  return {
    attemptId: a.attemptId,
    playerId: a.playerId,
    verdicts: { ...a.verdicts },
    points: resolved ? a.points : 0,
    speedBonus: resolved ? a.speedBonus : 0,
    penalty: resolved ? a.penalty : 0,
    pendingReview: a.status === 'reviewing',
  }
}

function publicRound(s: EngineState, round: RoundState, now: number): PublicRound {
  const last = round.attempts.at(-1)
  const answeringPlayerId = last && last.status !== 'resolved' ? last.playerId : null
  const showLast = ANSWERING_PHASES.has(s.phase) && last
  return {
    number: round.number,
    djId: round.djId,
    categoryIds: [...round.categoryIds],
    criteria: round.criteria.map((c) => ({ ...c })),
    trackSelected: round.track != null,
    autoSelected: round.autoSelected,
    clipDurationMs: clipDurationMs(s, round),
    playback: {
      mode: s.settings.playbackMode,
      status: round.playback.status,
      positionMs: round.playback.positionMs,
      updatedAt: round.playback.updatedAt,
      isRealAudio: isRealAudio(s),
      errorCode: round.playback.errorCode,
    },
    buzzer: publicBuzzer(s, round, now),
    activeBuzz: round.activeBuzz ? { ...round.activeBuzz } : null,
    answeringPlayerId: answeringPlayerId ?? (showLast ? last.playerId : null),
    attempts: round.attempts.filter((a) => a.status === 'reviewing' || a.status === 'resolved').map(publicAttempt),
    reveal: round.reveal ? clone(round.reveal) : null,
  }
}

export function buildPublicState(s: EngineState, now: number): PublicRoomState {
  const blockers = startBlockers(s)
  const round = s.round && isRoundPhase(s.phase) ? s.round : null
  return {
    version: s.version,
    serverNow: now,
    roomId: s.roomId,
    code: s.code,
    phase: publicPhase(s),
    suspendedPhase: s.suspension ? s.phase : null,
    recoveryReason: s.suspension?.kind === 'RECOVERING' ? s.suspension.reason : null,
    phaseStartedAt: s.suspension ? s.suspension.since : s.phaseStartedAt,
    deadline: s.suspension ? null : s.deadline,
    settings: clone(s.settings),
    players: playersBySeat(s).map((p) => ({
      id: p.id,
      name: p.name,
      avatar: { ...p.avatar },
      isHost: p.id === s.hostId,
      isDj: !!round && round.djId === p.id,
      connected: p.connected,
      score: p.score,
      seat: p.seat,
      latencyMs: p.latencyMs,
      streak: p.streak,
    })),
    hostId: s.hostId,
    spectatorCount: s.spectators.filter((sp) => sp.connected).length,
    spectators: s.spectators.map((sp) => ({ id: sp.id, connected: sp.connected })),
    playbackSetup: playbackSetup(s),
    gameNumber: s.gameNumber,
    totalRounds: s.settings.rounds,
    round: round ? publicRound(s, round, now) : null,
    previousRanks: { ...s.previousRanks },
    results: s.results ? clone(s.results) : null,
    canStart: { ok: blockers.length === 0, blockers },
  }
}

function buzzState(
  s: EngineState,
  round: RoundState | null,
  playerId: string,
  now: number,
): Pick<PrivatePlayerState, 'canBuzz' | 'buzzBlockedReason'> {
  if (!round) return { canBuzz: false, buzzBlockedReason: 'not_open' }
  if (round.djId === playerId) return { canBuzz: false, buzzBlockedReason: 'is_dj' }
  const window = round.buzzer.window
  const open = !s.suspension && (s.phase === 'LISTENING' || s.phase === 'STEAL') && isWindowOpen(round.buzzer, now)
  if (open && window?.eligiblePlayerIds.includes(playerId) && isPlayerConnected(s, playerId)) {
    return { canBuzz: true, buzzBlockedReason: null }
  }
  if (round.buzzedPlayerIds.includes(playerId)) {
    if (!s.settings.rebuzzAfterWrong) return { canBuzz: false, buzzBlockedReason: 'already_buzzed' }
    if (offeredCriteria(round, playerId).length === 0) return { canBuzz: false, buzzBlockedReason: 'answered_wrong' }
  }
  return { canBuzz: false, buzzBlockedReason: 'not_open' }
}

function djState(s: EngineState, round: RoundState, now: number): PrivateDjState {
  const attempt = round.attempts.at(-1)
  const reviewDeadline = effectiveDeadline(s, now) ?? now
  const reviews: PendingReview[] =
    attempt && attempt.status === 'reviewing'
      ? attempt.reviews
          .filter((r) => r.decision === null)
          .map((r) => ({
            reviewId: r.reviewId,
            playerId: attempt.playerId,
            criterion: r.criterion,
            submitted: r.submitted,
            expected: r.expected,
            deadline: reviewDeadline,
          }))
      : []
  return {
    roundNumber: round.number,
    suggestions: round.suggestions.map(toTrackCandidate),
    suggestionsStatus: round.suggestionsStatus,
    customEntryAllowed: s.settings.playbackMode !== 'demo' || s.settings.categoryIds.includes('custom'),
    selectedTrack: round.track ? toTrackCandidate(round.track) : null,
    clip: round.clip ? { ...round.clip } : null,
    reviews,
  }
}

function answerState(s: EngineState, round: RoundState, playerId: string, now: number): PrivateAnswerState | null {
  const attempt = round.attempts.at(-1)
  if (!attempt || attempt.playerId !== playerId || attempt.status === 'locked') return null
  if (s.phase !== 'ANSWERING' && s.phase !== 'ANSWER_VALIDATION') return null
  const deadline = s.phase === 'ANSWERING' ? (effectiveDeadline(s, now) ?? attempt.deadline) : attempt.deadline
  return {
    attemptId: attempt.attemptId,
    criteria: [...attempt.criteria],
    deadline: deadline ?? now,
    submitted: attempt.submittedAt != null,
    options: offeredOptions(round, attempt.criteria),
  }
}

/** Options only for the text criteria offered in this attempt. */
function offeredOptions(round: RoundState, criteria: readonly CriterionId[]): PrivateAnswerState['options'] {
  const all = round.answerOptions
  if (!all) return null
  const out: NonNullable<PrivateAnswerState['options']> = {}
  if (criteria.includes('title') && all.title?.length) out.title = [...all.title]
  if (criteria.includes('artist') && all.artist?.length) out.artist = [...all.artist]
  return out.title || out.artist ? out : null
}

export function buildPrivateState(s: EngineState, playerId: string, now: number): PrivatePlayerState {
  const player = findPlayer(s, playerId)
  if (!player) throw new Error(`PLAYER_NOT_FOUND: ${playerId}`)
  const round = s.round && isRoundPhase(s.phase) ? s.round : null
  const isDj = !!round && round.djId === playerId
  const mode = s.settings.playbackMode
  const isPlaybackController = mode === 'demo' ? controllerKey(s) === playerId : mode === 'manual' ? isDj : false
  return {
    version: s.version,
    playerId,
    isHost: s.hostId === playerId,
    isDj,
    isPlaybackController,
    ...buzzState(s, round, playerId, now),
    dj: round && isDj ? djState(s, round, now) : null,
    answer: round ? answerState(s, round, playerId, now) : null,
    myAttempts: round
      ? round.attempts
          .filter((a) => a.playerId === playerId && a.answer != null)
          .map((a) => ({
            attemptId: a.attemptId,
            answer: { ...a.answer },
            awaitingVote: a.voteCandidates.map((c) => c.criterion),
          }))
      : [],
    disputable: disputableFor(s, playerId),
  }
}

export function buildSpectatorState(s: EngineState, spectatorId: string): SpectatorState {
  return {
    spectatorId,
    isPlaybackController: s.settings.playbackMode === 'demo' && controllerKey(s) === spectatorId,
  }
}
