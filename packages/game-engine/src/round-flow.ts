/**
 * Round lifecycle: every phase entry and the work done at each transition
 * (docs/GAME_STATE_MACHINE.md §4). All functions mutate the working state in `ctx` and append
 * effects; validation happens before they are called (commands.ts).
 */
import { evaluateAnswer, type AnswerKey } from '@firstbeat/answer-engine'
import { closeWindow, createBuzzerState, openWindow, type BuzzOutcome } from '@firstbeat/buzzer-engine'
import { selectClipWindow } from '@firstbeat/music-intelligence'
import { applyScoreDelta, computeAward, computeGameResults, type RoundRecord } from '@firstbeat/scoring-engine'
import {
  AUTO_DJ_ID,
  enabledCriteria,
  pickRandom,
  toRevealedTrack,
  type AnswerInput,
  type CriterionId,
  type CriterionVerdict,
  type RevealInfo,
  type RoomSettings,
  type Track,
} from '@firstbeat/shared'
import type { Ctx } from './context'
import { armTimer, emit, emitEvent, setPhase, setPhaseUnderSuspension, suspend } from './context'
import { chooseNextDj, roundRobinAfter, type RotationPlayer } from './dj-rotation'
import type {
  AttemptRecord,
  EngineState,
  PlayerRecord,
  RecoveryReason,
  ReviewRecord,
  RoundCriterion,
  RoundState,
} from './model'
import {
  clipDurationMs,
  clipPositionAt,
  controllerConnected,
  controllerReady,
  freezePlayingPhase,
  issuePlayback,
  issuePrepare,
  markPlaying,
  markStatus,
  newPlayback,
  pausePlayback,
  playOnOrStop,
  stopPlayback,
  stopPlayingOn,
} from './playback'
import { connectedPlayers, currentRanks, findPlayer, isPlayerConnected, playersBySeat } from './players'
import { PLAYING_PHASES, isOneOf } from './transitions'
import { openNearMissVotes } from './votes'

// ───────────────────────────── helpers ─────────────────────────────

export function rotationPlayers(s: EngineState): RotationPlayer[] {
  return s.players.map((p) => ({ id: p.id, seat: p.seat, connected: p.connected }))
}

export function freshCriteria(settings: RoomSettings): RoundCriterion[] {
  return enabledCriteria(settings).map((id) => ({
    id,
    points: settings.criteria[id].points,
    status: 'open' as const,
    awardedTo: null,
  }))
}

/** A track is playable if at least one enabled criterion can be scored for it. */
export function trackPlayable(settings: RoomSettings, track: Track): boolean {
  return enabledCriteria(settings).some((c) => c !== 'year' || track.originalYear != null)
}

export function playedTrackIds(s: EngineState): string[] {
  return s.game?.playedTrackIds ?? []
}

function addPlayed(s: EngineState, trackId: string): void {
  if (s.game && !s.game.playedTrackIds.includes(trackId)) s.game.playedTrackIds.push(trackId)
}

/** The attempt that is not resolved yet (BUZZ_LOCKED → ANSWER_VALIDATION), if any. */
export function currentAttempt(round: RoundState): AttemptRecord | null {
  const last = round.attempts.at(-1)
  return last && last.status !== 'resolved' ? last : null
}

/** Open criteria a player may answer (excluding those they already answered wrong). */
export function offeredCriteria(round: RoundState, playerId: string): CriterionId[] {
  const wrong = round.wrongCriteria[playerId] ?? []
  return round.criteria.filter((c) => c.status === 'open' && !wrong.includes(c.id)).map((c) => c.id)
}

/** Steal eligibility (§4.8), ignoring connection state (checked when buzzing). */
export function stealEligible(s: EngineState, round: RoundState): string[] {
  return playersBySeat(s)
    .filter((p) => p.id !== round.djId)
    .filter((p) => {
      if (!round.buzzedPlayerIds.includes(p.id)) return true
      return s.settings.rebuzzAfterWrong && offeredCriteria(round, p.id).length > 0
    })
    .map((p) => p.id)
}

function answerKey(track: Track): AnswerKey {
  return {
    title: track.title,
    titleAliases: [...track.titleAliases],
    artists: [...track.artists],
    artistAliases: [...track.artistAliases],
    year: track.originalYear,
  }
}

/** Keeps only string fields for the offered criteria. */
function sanitizeAnswer(answer: AnswerInput, criteria: readonly CriterionId[]): AnswerInput {
  const out: AnswerInput = {}
  for (const c of criteria) {
    const value = answer[c]
    if (typeof value === 'string') out[c] = value
  }
  return out
}

export function pointsByPlayer(attempts: readonly AttemptRecord[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const a of attempts) out[a.playerId] = (out[a.playerId] ?? 0) + a.points
  return out
}

function roundRecord(round: RoundState): RoundRecord {
  const resolved = round.attempts.filter((a) => a.status === 'resolved')
  return {
    roundNumber: round.number,
    djId: round.djId,
    attempts: resolved.map((a) => ({
      playerId: a.playerId,
      reactionMs: a.reactionMs,
      isFirstBuzz: a.isFirstBuzz,
      verdicts: { ...a.verdicts },
      points: a.points,
    })),
    roundPoints: pointsByPlayer(resolved),
  }
}

function recordRound(s: EngineState, round: RoundState): void {
  if (round.recorded || !s.game) return
  s.game.rounds.push(roundRecord(round))
  round.recorded = true
}

function cloneTrack(track: Track): Track {
  return JSON.parse(JSON.stringify(track)) as Track
}

export function newRound(s: EngineState, number: number, dj: { id: string; seat: number }, at: number): RoundState {
  return {
    number,
    djId: dj.id,
    djSeat: dj.seat,
    startedAt: at,
    categoryIds: [...s.settings.categoryIds],
    criteria: freshCriteria(s.settings),
    track: null,
    autoSelected: false,
    clip: null,
    suggestions: [],
    suggestionsStatus: 'loading',
    awaitingAutoTrack: false,
    suggestionsRequestId: null,
    autoTrackRequestId: null,
    pendingAutoReply: null,
    djGraceHandledFor: null,
    playback: newPlayback(at),
    buzzer: createBuzzerState(),
    windowElapsedBeforeMs: 0,
    resumePoint: null,
    activeBuzz: null,
    attempts: [],
    buzzedPlayerIds: [],
    wrongCriteria: {},
    reveal: null,
    fact: null,
    answerOptions: null,
    recorded: false,
  }
}

/** Clears everything tied to the round's track (DJ replaced, server restart). */
export function resetRoundTrack(s: EngineState, round: RoundState, at: number): void {
  const fresh = newRound(s, round.number, { id: round.djId, seat: round.djSeat }, at)
  fresh.startedAt = round.startedAt
  Object.assign(round, fresh)
}

/** Emits REQUEST_SUGGESTIONS with a fresh requestId; only the reply echoing it is accepted. */
export function requestSuggestions(ctx: Ctx): void {
  const s = ctx.s
  const round = s.round!
  const requestId = ctx.deps.newId()
  round.suggestionsRequestId = requestId
  emit(ctx, {
    type: 'REQUEST_SUGGESTIONS',
    requestId,
    gameNumber: s.gameNumber,
    roundNumber: round.number,
    djId: round.djId,
    categoryIds: [...s.settings.categoryIds],
    excludeTrackIds: [...playedTrackIds(s)],
  })
}

/**
 * `preferred` if connected; else the next connected player after its seat (or `afterSeat`); else
 * anyone. The previous round's DJ is skipped unless nobody else is connected (§6: no two turns in a
 * row while another player could take the round).
 */
function resolveDj(
  s: EngineState,
  preferredId: string | null,
  afterSeat: number,
  previousDjId: string | null,
): PlayerRecord {
  const preferred = preferredId ? findPlayer(s, preferredId) : undefined
  const othersConnected = connectedPlayers(s).some((p) => p.id !== previousDjId)
  if (preferred?.connected && (preferred.id !== previousDjId || !othersConnected)) return preferred
  const players = rotationPlayers(s)
  const from = preferred?.seat ?? afterSeat
  const next = roundRobinAfter(players, from, previousDjId) ?? roundRobinAfter(players, from, null)
  const chosen = (next ? findPlayer(s, next) : undefined) ?? preferred ?? playersBySeat(s)[0]
  if (!chosen) throw new Error('No player available to be DJ')
  return chosen
}

// ───────────────────────────── game start / rounds ─────────────────────────────

export function startGame(ctx: Ctx, at: number): void {
  const s = ctx.s
  s.gameNumber += 1
  for (const p of s.players) {
    p.score = 0
    p.streak = 0
  }
  s.game = { number: s.gameNumber, startedAt: at, playedTrackIds: [], rounds: [], songs: [] }
  s.results = null
  emitEvent(ctx, { type: 'game_started', gameNumber: s.gameNumber })
  if (s.settings.djMode === 'auto') {
    beginRound(ctx, 1, null, 0, at, null)
    return
  }
  // The first DJ is chosen uniformly at random among connected players.
  const first = pickRandom(ctx.deps.rng, connectedPlayers(s)) ?? playersBySeat(s)[0]
  if (!first) throw new Error('Cannot start a game without players')
  beginRound(ctx, 1, first.id, first.seat, at, null)
}

export function beginRound(
  ctx: Ctx,
  number: number,
  preferredDjId: string | null,
  afterSeat: number,
  at: number,
  previousDjId: string | null,
): void {
  const s = ctx.s
  if (s.settings.djMode === 'auto') {
    // Auto DJ: nobody sits out. The game asks the server for a song right away (the same path as
    // a DJ who runs out of time) and every player may buzz; there is no DJ announcement.
    s.previousRanks = currentRanks(s)
    s.round = newRound(s, number, { id: AUTO_DJ_ID, seat: -1 }, at)
    setPhase(ctx, 'TRACK_SELECTION', at, at + ctx.deps.timing.preparePlaybackTimeoutMs)
    autoSelectTrack(ctx, at)
    return
  }
  const dj = resolveDj(s, preferredDjId, afterSeat, previousDjId)
  s.previousRanks = currentRanks(s)
  s.round = newRound(s, number, dj, at)
  setPhase(ctx, 'DJ_SELECTION', at, at + ctx.deps.timing.djAnnounceMs)
  emitEvent(ctx, { type: 'dj_assigned', playerId: dj.id, roundNumber: number })
  requestSuggestions(ctx)
}

export function enterTrackSelection(ctx: Ctx, at: number): void {
  setPhase(ctx, 'TRACK_SELECTION', at, at + ctx.s.settings.trackSelectionTimeSec * 1000)
}

/**
 * Hands the round to another DJ before any buzz: the round's track (if any) is excluded from the
 * game and TRACK_SELECTION restarts with a fresh timer. With `keepSuspension`, a PAUSED /
 * RECOVERING overlay stays in place and the timer starts when it ends.
 */
export function replaceDj(ctx: Ctx, dj: PlayerRecord, at: number, keepSuspension: boolean): void {
  const s = ctx.s
  const round = s.round!
  if (round.track) addPlayed(s, round.track.id)
  round.djId = dj.id
  round.djSeat = dj.seat
  resetRoundTrack(s, round, at)
  emitEvent(ctx, { type: 'dj_assigned', playerId: dj.id, roundNumber: round.number })
  requestSuggestions(ctx)
  const selectionMs = s.settings.trackSelectionTimeSec * 1000
  if (keepSuspension && s.suspension) setPhaseUnderSuspension(ctx, 'TRACK_SELECTION', at, selectionMs)
  else setPhase(ctx, 'TRACK_SELECTION', at, at + selectionMs)
}

/** Next connected DJ candidate after the current DJ (never the current DJ), or null. */
export function replacementDj(s: EngineState): PlayerRecord | null {
  const round = s.round!
  const id = roundRobinAfter(rotationPlayers(s), round.djSeat, round.djId)
  return id ? (findPlayer(s, id) ?? null) : null
}

// ───────────────────────────── track selection ─────────────────────────────

export function storeSuggestions(ctx: Ctx, tracks: Track[], status: 'ready' | 'empty' | 'error', at: number): void {
  const s = ctx.s
  const round = s.round!
  const played = new Set(playedTrackIds(s))
  const seen = new Set<string>()
  const usable = status === 'ready' ? tracks.filter((t) => !played.has(t.id) && !seen.has(t.id) && seen.add(t.id)) : []
  round.suggestions = usable.map(cloneTrack)
  round.suggestionsStatus = status === 'ready' ? (usable.length > 0 ? 'ready' : 'empty') : status
  // A late delivery while waiting for an automatic track resolves the wait immediately.
  if (round.awaitingAutoTrack && !s.suspension && s.phase === 'TRACK_SELECTION' && usable.length > 0) {
    autoSelectTrack(ctx, at)
  }
}

export function selectTrack(ctx: Ctx, track: Track, auto: boolean, at: number): void {
  const s = ctx.s
  const round = s.round!
  round.track = cloneTrack(track)
  round.autoSelected = auto
  round.awaitingAutoTrack = false
  round.autoTrackRequestId = null
  round.pendingAutoReply = null
  // `year` cannot be scored when the original year is unknown.
  round.criteria = freshCriteria(s.settings).map((c) =>
    c.id === 'year' && track.originalYear == null ? { ...c, status: 'closed' as const } : c,
  )
  const previousStartsMs = s.clipHistory[track.id] ?? []
  round.clip = selectClipWindow({
    trackId: track.id,
    durationMs: track.durationMs,
    clipDurationMs: s.settings.clipDurationSec * 1000,
    randomStart: s.settings.randomClipStart,
    rng: ctx.deps.rng,
    previousStartsMs: [...previousStartsMs],
  })
  s.clipHistory[track.id] = [...previousStartsMs, round.clip.startMs].slice(-10)
  emitEvent(ctx, { type: 'track_locked', roundNumber: round.number, auto })
  enterPreparing(ctx, at)
}

/** Stored suggestions that may still be auto-selected. */
export function usableSuggestions(s: EngineState, round: RoundState): Track[] {
  const played = new Set(playedTrackIds(s))
  return round.suggestions.filter((t) => !played.has(t.id) && trackPlayable(s.settings, t))
}

/** Picks a random usable stored suggestion, or asks the server for one (REQUEST_AUTO_TRACK). */
export function autoSelectTrack(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  const pick = pickRandom(ctx.deps.rng, usableSuggestions(s, round))
  if (pick) {
    selectTrack(ctx, pick, true, at)
    return
  }
  if (round.awaitingAutoTrack) return
  round.awaitingAutoTrack = true
  const requestId = ctx.deps.newId()
  round.autoTrackRequestId = requestId
  round.pendingAutoReply = null
  emit(ctx, {
    type: 'REQUEST_AUTO_TRACK',
    requestId,
    gameNumber: s.gameNumber,
    roundNumber: round.number,
    djId: round.djId,
    categoryIds: [...s.settings.categoryIds],
    excludeTrackIds: [...playedTrackIds(s)],
  })
  // Safety net: if the server never answers, the round is skipped (see GAME_STATE_MACHINE.md).
  armTimer(ctx, at, ctx.deps.timing.preparePlaybackTimeoutMs)
}

/**
 * Applies the server's answer to REQUEST_AUTO_TRACK that arrived while the room was suspended
 * (called when the suspension ends). Returns true if the round moved on.
 */
export function applyPendingAutoReply(ctx: Ctx, at: number): boolean {
  const s = ctx.s
  const round = s.round
  const reply = round?.pendingAutoReply
  if (!round || !reply) return false
  round.pendingAutoReply = null
  if (s.phase !== 'TRACK_SELECTION' || round.track || !round.awaitingAutoTrack) return false
  if (reply.kind === 'skip') {
    abandonRoundWithoutTrack(ctx, at)
    return true
  }
  if (playedTrackIds(s).includes(reply.track.id) || !trackPlayable(s.settings, reply.track)) return false
  selectTrack(ctx, reply.track, true, at)
  return true
}

// ───────────────────────────── playback phases ─────────────────────────────

export function enterRecovering(ctx: Ctx, reason: RecoveryReason, at: number): void {
  const s = ctx.s
  if (!s.suspension && isOneOf(s.phase, PLAYING_PHASES)) freezePlayingPhase(ctx, at)
  suspend(ctx, 'RECOVERING', reason, at)
}

/** PREPARING_PLAYBACK: cue the clip on the controller (or recover if it is unreachable). */
export function enterPreparing(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  const t = ctx.deps.timing
  const timeout = s.settings.playbackMode === 'manual' ? t.prepareManualTimeoutMs : t.preparePlaybackTimeoutMs
  setPhase(ctx, 'PREPARING_PLAYBACK', at, at + timeout)
  round.playback.playStartDeadline = null
  if (!controllerConnected(s)) {
    round.playback.preparedFor = null
    enterRecovering(ctx, s.settings.playbackMode === 'manual' ? 'dj_lost' : 'playback_controller_lost', at)
    return
  }
  issuePrepare(ctx, at)
  round.playback.errorCode = null
  markStatus(round, 'preparing', round.resumePoint?.fromClipMs ?? 0, at)
}

/** COUNTDOWN: schedule play (fresh) or resume (re-entry) at the end of the countdown. */
export function enterCountdown(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  const t = ctx.deps.timing
  const startAt = at + t.countdownMs
  setPhase(ctx, 'COUNTDOWN', at, startAt)
  const point = round.resumePoint
  const fromClipMs = point ? point.fromClipMs : 0
  round.playback.playCommandId = issuePlayback(
    ctx,
    { action: point ? 'resume' : 'play', atServerTime: startAt, fromClipMs },
    at,
  )
  round.playback.anchor = { startedAt: startAt, fromClipMs }
  round.playback.playStartDeadline =
    s.settings.playbackMode === 'manual' ? null : startAt + t.playbackStartTimeoutMs
  markStatus(round, 'ready', fromClipMs, at)
}

/** End of COUNTDOWN: a fresh LISTENING window, or the suspended LISTENING/STEAL window continues. */
export function enterBuzzPhase(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  const point = round.resumePoint
  round.resumePoint = null
  markPlaying(round)
  if (point) {
    openBuzzPhase(ctx, point.phase, at, point.windowRemainingMs, point.eligiblePlayerIds, point.elapsedOpenMs)
    return
  }
  const eligible = playersBySeat(s)
    .filter((p) => p.id !== round.djId)
    .map((p) => p.id)
  openBuzzPhase(ctx, 'LISTENING', at, clipDurationMs(s, round) + ctx.deps.timing.buzzGraceAfterClipMs, eligible, 0)
}

export function openBuzzPhase(
  ctx: Ctx,
  phase: 'LISTENING' | 'STEAL',
  at: number,
  windowMs: number,
  eligible: readonly string[],
  elapsedBeforeMs: number,
): void {
  const s = ctx.s
  const round = s.round!
  const members = new Set(s.players.map((p) => p.id))
  const closesAt = at + Math.max(1, windowMs)
  round.buzzer = openWindow(round.buzzer, {
    id: ctx.deps.newId(),
    eligiblePlayerIds: eligible.filter((id) => members.has(id) && id !== round.djId),
    opensAt: at,
    closesAt,
  })
  round.windowElapsedBeforeMs = elapsedBeforeMs
  setPhase(ctx, phase, at, closesAt)
}

// ───────────────────────────── buzz → answer → validation ─────────────────────────────

export function acceptBuzz(
  ctx: Ctx,
  playerId: string,
  buzzId: string,
  outcome: Extract<BuzzOutcome, { accepted: true }>,
  at: number,
): void {
  const s = ctx.s
  const round = s.round!
  const reactionMs = round.windowElapsedBeforeMs + outcome.reactionMs
  const clipPositionMs = clipPositionAt(s, round, at)
  round.attempts.push({
    attemptId: ctx.deps.newId(),
    playerId,
    buzzId,
    windowId: outcome.windowId,
    acceptedAt: at,
    reactionMs,
    isFirstBuzz: round.attempts.length === 0,
    clipPositionMs,
    criteria: [],
    deadline: null,
    answer: null,
    submittedAt: null,
    status: 'locked',
    verdicts: {},
    reviews: [],
    voteCandidates: [],
    points: 0,
    speedBonus: 0,
    penalty: 0,
    awarded: [],
  })
  if (!round.buzzedPlayerIds.includes(playerId)) round.buzzedPlayerIds.push(playerId)
  round.activeBuzz = { playerId, acceptedAt: at, reactionMs }
  emitEvent(ctx, { type: 'buzz_accepted', playerId, reactionMs, roundNumber: round.number })
  pausePlayback(ctx, at)
  setPhase(ctx, 'BUZZ_LOCKED', at, at + ctx.deps.timing.buzzLockedMs)
}

export function enterAnswering(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  const attempt = currentAttempt(round)
  if (!attempt) throw new Error('ANSWERING without an attempt')
  attempt.criteria = offeredCriteria(round, attempt.playerId)
  attempt.status = 'answering'
  attempt.deadline = at + s.settings.answerTimeSec * 1000
  setPhase(ctx, 'ANSWERING', at, attempt.deadline)
  if (attempt.criteria.length === 0) submitAttempt(ctx, {}, at)
}

/** Evaluates the current attempt (an empty answer on timeout / when the player left). */
export function submitAttempt(ctx: Ctx, answer: AnswerInput, at: number): void {
  const s = ctx.s
  const round = s.round!
  const attempt = currentAttempt(round)
  if (!attempt || !round.track) throw new Error('No attempt to submit')
  if (attempt.status === 'locked') attempt.criteria = offeredCriteria(round, attempt.playerId)
  if (s.settings.answerStyle === 'aloud') {
    submitAloud(ctx, attempt, at)
    return
  }
  attempt.answer = sanitizeAnswer(answer, attempt.criteria)
  attempt.submittedAt = at
  const evaluations =
    attempt.criteria.length > 0
      ? evaluateAnswer(attempt.answer, answerKey(round.track), {
          criteria: attempt.criteria,
          yearTolerance: s.settings.yearTolerance,
        })
      : {}
  const djCanReview =
    s.settings.validationMode === 'dj_review' && isPlayerConnected(s, round.djId) && round.djId !== attempt.playerId
  const verdicts: Partial<Record<CriterionId, CriterionVerdict>> = {}
  const reviews: ReviewRecord[] = []
  for (const criterion of attempt.criteria) {
    const evaluation = evaluations[criterion]
    if (!evaluation || !evaluation.attempted || evaluation.verdict === 'not_attempted') {
      verdicts[criterion] = 'not_attempted'
    } else if (evaluation.verdict === 'correct' || evaluation.verdict === 'incorrect') {
      verdicts[criterion] = evaluation.verdict
    } else if (djCanReview) {
      reviews.push({
        reviewId: ctx.deps.newId(),
        criterion,
        submitted: evaluation.submitted,
        expected: evaluation.expected,
        decision: null,
        decidedBy: null,
      })
    } else {
      // Nobody can review it now: rejected for the moment, the other players vote at the reveal.
      verdicts[criterion] = 'incorrect'
      attempt.voteCandidates.push({ criterion, submitted: evaluation.submitted, expected: evaluation.expected })
    }
  }
  attempt.verdicts = verdicts
  attempt.reviews = reviews
  setPhase(ctx, 'ANSWER_VALIDATION', at, null)
  if (reviews.length > 0) {
    attempt.status = 'reviewing'
    armTimer(ctx, at, ctx.deps.timing.djReviewTimeoutMs)
  } else {
    finalizeAttempt(ctx, at)
  }
}

/**
 * "Ütle valjusti" (D-024): the answer was said out loud, so the game cannot judge it. Every offered
 * criterion is wrong for now and goes to a players' vote at the reveal, which follows at once — the
 * others heard the answer, so there is no steal. No points, no penalty until a vote accepts.
 */
function submitAloud(ctx: Ctx, attempt: AttemptRecord, at: number): void {
  const round = ctx.s.round!
  const track = round.track!
  const expected: Record<CriterionId, string> = {
    title: track.title,
    artist: track.artists.join(', '),
    year: track.originalYear == null ? '' : String(track.originalYear),
  }
  attempt.answer = {}
  attempt.submittedAt = at
  attempt.verdicts = Object.fromEntries(attempt.criteria.map((c) => [c, 'incorrect' as const]))
  attempt.voteCandidates = attempt.criteria
    .filter((c) => expected[c] !== '')
    .map((c) => ({ criterion: c, submitted: '', expected: expected[c], kind: 'aloud' as const }))
  attempt.points = 0
  attempt.speedBonus = 0
  attempt.penalty = 0
  attempt.awarded = []
  attempt.status = 'resolved'
  enterReveal(ctx, 'answered_aloud', at)
}

export function decideReview(
  ctx: Ctx,
  review: ReviewRecord,
  accept: boolean,
  decidedBy: NonNullable<ReviewRecord['decidedBy']>,
  at: number,
): void {
  review.decision = accept ? 'accepted' : 'rejected'
  review.decidedBy = decidedBy
  const attempt = currentAttempt(ctx.s.round!)
  if (attempt && attempt.reviews.every((r) => r.decision !== null)) finalizeAttempt(ctx, at)
}

/** Conservative default: every undecided review is rejected. */
export function rejectPendingReviews(
  ctx: Ctx,
  decidedBy: 'timeout' | 'dj_absent' | 'player_left',
  at: number,
): void {
  const attempt = currentAttempt(ctx.s.round!)
  if (!attempt || attempt.status !== 'reviewing') return
  for (const review of attempt.reviews) {
    if (review.decision === null) {
      review.decision = 'rejected'
      review.decidedBy = decidedBy
      // The DJ did not decide: the players vote at the reveal (not when the answerer left).
      if (decidedBy !== 'player_left') {
        attempt.voteCandidates.push({ criterion: review.criterion, submitted: review.submitted, expected: review.expected })
      }
    }
  }
  finalizeAttempt(ctx, at)
}

/** Applies the verdicts: award criteria, update the score, show the result for answerResultMs. */
export function finalizeAttempt(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  const attempt = currentAttempt(round)
  if (!attempt) throw new Error('No attempt to finalize')
  for (const review of attempt.reviews) {
    attempt.verdicts[review.criterion] = review.decision === 'accepted' ? 'correct' : 'incorrect'
  }
  const award = computeAward({
    criteria: round.criteria.map((c) => ({ id: c.id, points: c.points, status: c.status })),
    verdicts: attempt.verdicts,
    settings: s.settings,
    reactionMs: attempt.reactionMs,
    isFirstBuzzOfRound: attempt.isFirstBuzz,
  })
  // Nothing is ever awarded to a player who is no longer in the room: their criteria stay open
  // for steals and no points are booked.
  const player = findPlayer(s, attempt.playerId)
  const awarded = player ? award.awarded : []
  for (const id of awarded) {
    const criterion = round.criteria.find((c) => c.id === id)
    // Already-awarded criteria are never awarded again.
    if (criterion && criterion.status === 'open') {
      criterion.status = 'awarded'
      criterion.awardedTo = attempt.playerId
    }
  }
  if (player) player.score = applyScoreDelta(player.score, award.total)
  attempt.points = player ? award.total : 0
  attempt.speedBonus = player ? award.speedBonus : 0
  attempt.penalty = player ? award.penalty : 0
  attempt.awarded = [...awarded]
  const wrong = attempt.criteria.filter((c) => attempt.verdicts[c] === 'incorrect')
  if (wrong.length > 0) {
    round.wrongCriteria[attempt.playerId] = [...new Set([...(round.wrongCriteria[attempt.playerId] ?? []), ...wrong])]
  }
  attempt.status = 'resolved'
  emitEvent(ctx, {
    type: 'answer_result',
    playerId: attempt.playerId,
    roundNumber: round.number,
    verdicts: { ...attempt.verdicts },
    points: attempt.points,
  })
  armTimer(ctx, at, ctx.deps.timing.answerResultMs)
}

/** End of the result display: steal, or reveal. */
export function afterValidation(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  if (!round.criteria.some((c) => c.status === 'open')) {
    enterReveal(ctx, 'all_resolved', at)
    return
  }
  if (!s.settings.stealingEnabled) {
    enterReveal(ctx, 'no_eligible_players', at)
    return
  }
  const eligible = stealEligible(s, round)
  if (!eligible.some((id) => isPlayerConnected(s, id))) {
    enterReveal(ctx, 'no_eligible_players', at)
    return
  }
  enterSteal(ctx, eligible, at)
}

export function enterSteal(ctx: Ctx, eligible: readonly string[], at: number): void {
  const s = ctx.s
  const round = s.round!
  const t = ctx.deps.timing
  round.activeBuzz = null
  const from = round.playback.pausedAtClipMs
  const remainingClipMs = Math.max(0, clipDurationMs(s, round) - from)
  let windowMs = Math.max(remainingClipMs + t.buzzGraceAfterClipMs, t.stealMinWindowMs)
  // Resume only on a controller that still has the clip prepared; otherwise the steal is silent.
  if (remainingClipMs > 0 && controllerReady(s)) {
    const startAt = at + t.playbackLeadMs
    round.playback.playCommandId = issuePlayback(ctx, { action: 'resume', atServerTime: startAt, fromClipMs: from }, at)
    round.playback.anchor = { startedAt: startAt, fromClipMs: from }
    markPlaying(round)
    windowMs = Math.max(t.playbackLeadMs + remainingClipMs + t.buzzGraceAfterClipMs, t.stealMinWindowMs)
  }
  openBuzzPhase(ctx, 'STEAL', at, windowMs, eligible, 0)
  emitEvent(ctx, {
    type: 'steal_opened',
    roundNumber: round.number,
    criteria: round.criteria.filter((c) => c.status === 'open').map((c) => c.id),
  })
}

// ───────────────────────────── reveal / round end ─────────────────────────────

export function enterReveal(ctx: Ctx, endReason: RevealInfo['endReason'], at: number): void {
  const s = ctx.s
  const round = s.round!
  const track = round.track
  if (!track) throw new Error('TRACK_REVEAL without a track')
  round.buzzer = closeWindow(round.buzzer, at)
  // The song plays on while the answer is revealed (D-024); it fades out when the next round starts.
  playOnOrStop(ctx, at)
  // Unfinished attempts (skipped mid-answer) are discarded.
  round.attempts = round.attempts.filter((a) => a.status === 'resolved')
  round.activeBuzz = null
  round.resumePoint = null
  const roundPoints = pointsByPlayer(round.attempts)
  round.reveal = {
    track: toRevealedTrack(track),
    clip: round.clip ? { ...round.clip } : null,
    attempts: revealAttempts(round),
    roundPoints,
    nextDjId: decideNextDj(ctx, round, roundPoints),
    votes: [],
    fact: round.fact,
    endReason,
  }
  addPlayed(s, track.id)
  recordRound(s, round)
  s.game?.songs.push({ title: track.title, artists: [...track.artists], year: track.originalYear })
  setPhase(ctx, 'TRACK_REVEAL', at, at + ctx.deps.timing.trackRevealMs)
  emitEvent(ctx, { type: 'round_revealed', roundNumber: round.number })
  openNearMissVotes(ctx, at)
}

export function revealAttempts(round: RoundState): RevealInfo['attempts'] {
  return round.attempts.map((a) => ({
    attemptId: a.attemptId,
    playerId: a.playerId,
    answer: { ...(a.answer ?? {}) },
    verdicts: { ...a.verdicts },
    points: a.points,
  }))
}

/** The next DJ, chosen from this round's outcome (null after the last round and with Auto DJ). */
export function decideNextDj(ctx: Ctx, round: RoundState, roundPoints: Record<string, number>): string | null {
  const s = ctx.s
  if (round.number >= s.settings.rounds || s.settings.djMode === 'auto') return null
  return chooseNextDj({
    rule: s.settings.djRotation,
    currentDjId: round.djId,
    currentDjSeat: round.djSeat,
    players: rotationPlayers(s),
    attempts: round.attempts.map((a) => ({ playerId: a.playerId, acceptedAt: a.acceptedAt, verdicts: a.verdicts })),
    roundPoints,
    rng: ctx.deps.rng,
  })
}

/** Updates the recorded round after a vote changed its verdicts / points. */
export function rerecordRound(s: EngineState, round: RoundState): void {
  const records = s.game?.rounds
  const index = records?.findIndex((r) => r.roundNumber === round.number) ?? -1
  if (records && index >= 0) records[index] = roundRecord(round)
}

export function enterRoundComplete(ctx: Ctx, at: number): void {
  updateStreaks(ctx)
  setPhase(ctx, 'ROUND_COMPLETE', at, at + ctx.deps.timing.roundCompleteMs)
}

/**
 * Votes are decided by now: a player who scored this round extends their streak, one who did not
 * loses it; the DJ (who could not guess) keeps theirs. From 3 in a row each step is announced.
 */
function updateStreaks(ctx: Ctx): void {
  const s = ctx.s
  const round = s.round
  const points = round?.reveal?.roundPoints
  if (!round || !points) return
  for (const p of s.players) {
    if (p.id === round.djId) continue
    p.streak = (points[p.id] ?? 0) > 0 ? p.streak + 1 : 0
    if (p.streak >= 3) emitEvent(ctx, { type: 'streak', playerId: p.id, count: p.streak })
  }
}

export function advanceAfterRound(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  stopPlayingOn(ctx, at)
  if (round.number >= s.settings.rounds) enterGameComplete(ctx, at)
  else beginRound(ctx, round.number + 1, round.reveal?.nextDjId ?? null, round.djSeat, at, round.djId)
}

/** A round without a track is abandoned: the next round starts (it still counts towards `rounds`). */
export function abandonRoundWithoutTrack(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  if (round.number >= s.settings.rounds) enterGameComplete(ctx, at)
  else beginRound(ctx, round.number + 1, null, round.djSeat, at, round.djId)
}

export function skipRound(ctx: Ctx, endReason: RevealInfo['endReason'], at: number): void {
  if (ctx.s.round?.track) enterReveal(ctx, endReason, at)
  else abandonRoundWithoutTrack(ctx, at)
}

export function enterGameComplete(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round
  stopPlayingOn(ctx, at)
  if (round?.track && !round.reveal) {
    stopPlayback(ctx, at)
    round.attempts = round.attempts.filter((a) => a.status === 'resolved')
    if (round.attempts.length > 0) {
      addPlayed(s, round.track.id)
      recordRound(s, round)
    }
  }
  const results = {
    ...computeGameResults({
      gameNumber: s.gameNumber,
      finishedAt: at,
      players: s.players.map((p) => ({ id: p.id, score: p.score, seat: p.seat })),
      rounds: s.game?.rounds ?? [],
    }),
    songs: (s.game?.songs ?? []).map((song) => ({ ...song, artists: [...song.artists] })),
  }
  s.results = results
  s.round = null
  setPhase(ctx, 'GAME_COMPLETE', at, null)
  emit(ctx, { type: 'GAME_FINISHED', results: JSON.parse(JSON.stringify(results)) as typeof results })
  const leaders = results.ranking.filter((r) => r.rank === 1)
  const winnerId = leaders.length === 1 && leaders[0]!.score > 0 ? leaders[0]!.playerId : null
  emitEvent(ctx, { type: 'game_finished', gameNumber: s.gameNumber, winnerId })
}

export function returnToLobby(ctx: Ctx, at: number): void {
  const s = ctx.s
  for (const p of s.players) {
    p.score = 0
    p.streak = 0
  }
  s.round = null
  s.game = null
  s.results = null
  s.previousRanks = {}
  setPhase(ctx, 'LOBBY', at, null)
}

export function abortRoom(ctx: Ctx, at: number): void {
  const s = ctx.s
  s.round = null
  setPhase(ctx, 'ABORTED', at, null)
  emit(ctx, { type: 'ROOM_EMPTY' })
  emitEvent(ctx, { type: 'game_aborted' })
}
