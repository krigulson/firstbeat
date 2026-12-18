/**
 * Players' votes on answers at TRACK_REVEAL (D-024).
 *
 * - 'close': a near miss nobody reviewed (no DJ / DJ timed out or absent). It was rejected for the
 *   moment; at the reveal the other players vote, and it is ACCEPTED unless more vote no (a tie or
 *   silence forgives the typo).
 * - 'dispute': the answering player says the game judged an answer wrongly (once per criterion).
 *   It is accepted only if more players vote yes than no.
 *
 * Votes happen only once the track is revealed, so nobody learns the answer from a vote. All open
 * votes close at the TRACK_REVEAL deadline (extended for them), which pause / restart handle like any
 * phase timer. An accepted vote re-scores the attempt as if the criterion had been correct: points,
 * speed bonus, penalty refund. A criterion someone else stole in the meantime stays theirs (both
 * keep the points).
 */
import { applyScoreDelta, computeAward } from '@firstbeat/scoring-engine'
import type { AnswerVote, CriterionId } from '@firstbeat/shared'
import type { Ctx } from './context'
import { armTimer, emitEvent, fail } from './context'
import type { AttemptRecord, EngineState, RoundState } from './model'
import { findPlayer, isPlayerConnected } from './players'
import { decideNextDj, pointsByPlayer, revealAttempts, rerecordRound } from './round-flow'

/** Shown briefly after the last open vote is decided before the round moves on. */
const RESULT_DISPLAY_MS = 2_500

/** Connected players other than the one who answered. */
export function eligibleVoters(s: EngineState, vote: Pick<AnswerVote, 'playerId'>): string[] {
  return s.players.filter((p) => p.id !== vote.playerId && isPlayerConnected(s, p.id)).map((p) => p.id)
}

function votes(round: RoundState): AnswerVote[] {
  return round.reveal?.votes ?? []
}

/** At the reveal: one 'close' vote per unreviewed near miss of a player still in the room. */
export function openNearMissVotes(ctx: Ctx, at: number): void {
  const s = ctx.s
  const round = s.round!
  for (const attempt of round.attempts) {
    if (attempt.status !== 'resolved' || !findPlayer(s, attempt.playerId)) continue
    for (const c of attempt.voteCandidates) {
      if (attempt.verdicts[c.criterion] !== 'incorrect') continue
      addVote(ctx, attempt, c.criterion, c.submitted, c.expected, c.kind ?? 'close')
    }
  }
  afterChange(ctx, at, true)
}

/** The answering player disputes a criterion the game judged wrong. */
export function disputeAnswer(ctx: Ctx, by: string, attemptId: string, criterion: CriterionId, at: number): void {
  const s = ctx.s
  const round = s.round
  if (!round?.reveal) fail('INVALID_PHASE', 'Nothing revealed')
  const attempt = round.attempts.find((a) => a.attemptId === attemptId)
  if (!attempt) fail('STALE', 'Unknown attempt')
  if (attempt.playerId !== by) fail('NOT_ELIGIBLE', 'Only the answering player can dispute')
  if (!canDispute(round, attempt, criterion)) fail('NOT_ELIGIBLE', 'This answer cannot be disputed')
  const submitted = (attempt.answer?.[criterion] ?? '').trim()
  addVote(ctx, attempt, criterion, submitted, expectedText(round, criterion), 'dispute')
  afterChange(ctx, at, true)
}

/** Criteria of own resolved attempts that may still be disputed (for the private view). */
export function disputableFor(s: EngineState, playerId: string): Array<{ attemptId: string; criterion: CriterionId }> {
  const round = s.round
  if (!round?.reveal || s.phase !== 'TRACK_REVEAL' || s.suspension) return []
  const out: Array<{ attemptId: string; criterion: CriterionId }> = []
  for (const attempt of round.attempts) {
    if (attempt.playerId !== playerId) continue
    for (const criterion of attempt.criteria) {
      if (canDispute(round, attempt, criterion)) out.push({ attemptId: attempt.attemptId, criterion })
    }
  }
  return out
}

function canDispute(round: RoundState, attempt: AttemptRecord, criterion: CriterionId): boolean {
  if (attempt.status !== 'resolved' || !attempt.criteria.includes(criterion)) return false
  if (attempt.verdicts[criterion] !== 'incorrect') return false
  if ((attempt.answer?.[criterion] ?? '').trim() === '') return false
  // The DJ's own decision on a near miss is final.
  if (attempt.reviews.some((r) => r.criterion === criterion && r.decidedBy === 'dj')) return false
  return !votes(round).some((v) => v.attemptId === attempt.attemptId && v.criterion === criterion)
}

function expectedText(round: RoundState, criterion: CriterionId): string {
  const track = round.reveal!.track
  if (criterion === 'title') return track.title
  if (criterion === 'artist') return track.artists.join(', ')
  return track.year == null ? '' : String(track.year)
}

function addVote(
  ctx: Ctx,
  attempt: AttemptRecord,
  criterion: CriterionId,
  submitted: string,
  expected: string,
  kind: AnswerVote['kind'],
): void {
  const round = ctx.s.round!
  round.reveal!.votes.push({
    voteId: ctx.deps.newId(),
    attemptId: attempt.attemptId,
    playerId: attempt.playerId,
    criterion,
    submitted,
    expected,
    kind,
    yesBy: [],
    noBy: [],
    result: 'open',
    points: 0,
  })
}

/** A player votes (or changes their vote) on an open vote. */
export function castVote(ctx: Ctx, by: string, voteId: string, accept: boolean, at: number): void {
  const s = ctx.s
  const vote = s.round ? votes(s.round).find((v) => v.voteId === voteId) : undefined
  if (!vote) fail('STALE', 'Unknown vote')
  if (vote.result !== 'open') fail('DUPLICATE', 'Vote already decided')
  if (vote.playerId === by) fail('NOT_ELIGIBLE', 'You cannot vote on your own answer')
  if ((accept ? vote.yesBy : vote.noBy).includes(by)) {
    ctx.noop = true
    return
  }
  vote.yesBy = vote.yesBy.filter((id) => id !== by)
  vote.noBy = vote.noBy.filter((id) => id !== by)
  ;(accept ? vote.yesBy : vote.noBy).push(by)
  // Everyone who can vote has voted: decide now.
  if (eligibleVoters(s, vote).every((id) => vote.yesBy.includes(id) || vote.noBy.includes(id))) decideVote(ctx, vote)
  afterChange(ctx, at, false)
}

/**
 * TRACK_REVEAL deadline: decides whatever is still open and shows the result briefly. Returns false
 * when nothing was open (the reveal can end).
 */
export function closeOpenVotesAtDeadline(ctx: Ctx, at: number): boolean {
  const round = ctx.s.round
  if (!round) return false
  const open = votes(round).filter((v) => v.result === 'open')
  for (const vote of open) decideVote(ctx, vote)
  if (open.length === 0) return false
  armTimer(ctx, at, RESULT_DISPLAY_MS)
  return true
}

function isAccepted(vote: AnswerVote): boolean {
  const yes = vote.yesBy.length
  const no = vote.noBy.length
  return vote.kind === 'close' ? yes >= no : yes > no
}

function decideVote(ctx: Ctx, vote: AnswerVote): void {
  const s = ctx.s
  const round = s.round!
  // Nobody (else) left to vote on a near miss → forgiven; a dispute nobody backs → rejected.
  const accepted = isAccepted(vote)
  vote.result = accepted ? 'accepted' : 'rejected'
  if (accepted) vote.points = applyAcceptedVote(ctx, round, vote)
  emitEvent(ctx, {
    type: 'answer_vote_result',
    roundNumber: round.number,
    playerId: vote.playerId,
    criterion: vote.criterion,
    accepted,
    points: vote.points,
  })
}

/** Re-scores the attempt with the criterion correct; returns the points added. */
function applyAcceptedVote(ctx: Ctx, round: RoundState, vote: AnswerVote): number {
  const s = ctx.s
  const attempt = round.attempts.find((a) => a.attemptId === vote.attemptId)
  if (!attempt) return 0
  attempt.verdicts[vote.criterion] = 'correct'
  attempt.voteCandidates = attempt.voteCandidates.filter((c) => c.criterion !== vote.criterion)
  const player = findPlayer(s, attempt.playerId)
  let delta = 0
  if (player) {
    // Every offered criterion was open when the player answered.
    const award = computeAward({
      criteria: attempt.criteria.map((id) => ({
        id,
        points: round.criteria.find((c) => c.id === id)?.points ?? 0,
        status: 'open' as const,
      })),
      verdicts: attempt.verdicts,
      settings: { ...s.settings, clipDurationSec: (round.clip?.durationMs ?? s.settings.clipDurationSec * 1000) / 1000 },
      reactionMs: attempt.reactionMs,
      isFirstBuzzOfRound: attempt.isFirstBuzz,
    })
    delta = award.total - attempt.points
    player.score = applyScoreDelta(player.score, delta)
    attempt.points = award.total
    attempt.speedBonus = award.speedBonus
    attempt.penalty = award.penalty
    attempt.awarded = [...award.awarded]
    const criterion = round.criteria.find((c) => c.id === vote.criterion)
    if (criterion && criterion.status === 'open') {
      criterion.status = 'awarded'
      criterion.awardedTo = attempt.playerId
    }
  }
  const wrong = round.wrongCriteria[attempt.playerId]
  if (wrong) round.wrongCriteria[attempt.playerId] = wrong.filter((c) => c !== vote.criterion)
  // Refresh what the reveal shows and what the game history records.
  const reveal = round.reveal!
  reveal.attempts = revealAttempts(round)
  reveal.roundPoints = pointsByPlayer(round.attempts)
  const rule = s.settings.djRotation
  if (rule === 'first_correct' || rule === 'winner_takes_dj') reveal.nextDjId = decideNextDj(ctx, round, reveal.roundPoints)
  rerecordRound(s, round)
  return delta
}

/**
 * Keeps the TRACK_REVEAL timer in step with the votes: while any is open the reveal lasts at least
 * `answerVoteMs` from the latest opening (`opened`); once all are decided, it ends after a short
 * look at the result (never later than already planned, never before the normal reveal time).
 */
function afterChange(ctx: Ctx, at: number, opened: boolean): void {
  const s = ctx.s
  const round = s.round!
  const all = votes(round)
  if (all.length === 0 || s.suspension) return
  const t = ctx.deps.timing
  const normalEnd = s.phaseStartedAt + t.trackRevealMs
  const current = s.deadline ?? normalEnd
  const open = all.filter((v) => v.result === 'open')
  // Decide votes nobody can vote on (e.g. everyone else is offline) straight away.
  for (const vote of open) if (eligibleVoters(s, vote).length === 0) decideVote(ctx, vote)
  if (all.some((v) => v.result === 'open')) {
    if (opened) armTimer(ctx, at, Math.max(current, at + t.answerVoteMs) - at)
  } else {
    // All decided: a short look at the result, but never shorter than the normal reveal.
    armTimer(ctx, at, Math.max(normalEnd, at + RESULT_DISPLAY_MS) - at)
  }
}
