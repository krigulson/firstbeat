import { describe, expect, it } from 'vitest'
import type { RoomSettingsPatch } from '@firstbeat/shared'
import { CLOSE_TITLE, Harness, TIMINGS, correctAnswer, makeTrack } from './harness'

/** Automatic validation, no steals: a wrong / near-miss answer goes straight to the reveal. */
function revealAfter(answer: { title?: string; artist?: string }, settings: RoomSettingsPatch = {}) {
  const h = new Harness({ settings: { validationMode: 'automatic', stealingEnabled: false, ...settings } })
  h.start()
  h.toListening(makeTrack(0)) // Bohemian Rhapsody — Queen
  const [answerer, ...others] = h.nonDj()
  h.answerFully(answerer!, answer)
  const before = JSON.stringify(h.pub())
  h.advance(TIMINGS.answerResultMs)
  expect(h.phase()).toBe('TRACK_REVEAL')
  return { h, answerer: answerer!, voters: [...others, h.dj()].filter((id) => id !== answerer), before }
}

function votesOf(h: Harness) {
  return h.round().reveal!.votes
}

describe('answer votes at the reveal (D-024)', () => {
  it('a near miss nobody reviewed is voted on at the reveal — never shown before it', () => {
    const { h, answerer, before } = revealAfter({ title: CLOSE_TITLE })
    expect(before).not.toContain(CLOSE_TITLE)
    expect(votesOf(h)).toEqual([
      expect.objectContaining({
        playerId: answerer,
        criterion: 'title',
        submitted: CLOSE_TITLE,
        expected: 'Bohemian Rhapsody',
        kind: 'close',
        result: 'open',
        yesBy: [],
        noBy: [],
      }),
    ])
    // The reveal lasts for the vote.
    expect(h.pub().deadline).toBe(h.now + Math.max(TIMINGS.trackRevealMs, TIMINGS.answerVoteMs))
  })

  it('the answerer is told during the round that the others will vote', () => {
    const h = new Harness({ settings: { validationMode: 'automatic', stealingEnabled: false } })
    h.start()
    h.toListening(makeTrack(0))
    const [answerer] = h.nonDj()
    h.answerFully(answerer!, { title: CLOSE_TITLE })
    expect(h.priv(answerer!).myAttempts[0]!.awaitingVote).toEqual(['title'])
  })

  it('silence forgives a near miss: accepted at the deadline, points booked, result shown briefly', () => {
    const { h, answerer } = revealAfter({ title: CLOSE_TITLE })
    const score = h.pub().players.find((p) => p.id === answerer)!.score
    h.next() // vote deadline
    expect(votesOf(h)[0]).toMatchObject({ result: 'accepted', points: 10 })
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.pub().players.find((p) => p.id === answerer)!.score).toBe(score + 10)
    expect(h.round().reveal!.roundPoints[answerer]).toBe(10)
    expect(h.round().reveal!.attempts[0]!.verdicts.title).toBe('correct')
    expect(h.round().criteria.find((c) => c.id === 'title')).toMatchObject({ status: 'awarded', awardedTo: answerer })
    expect(h.events('answer_vote_result')).toEqual([
      expect.objectContaining({ playerId: answerer, criterion: 'title', accepted: true, points: 10 }),
    ])
    h.advance(2_500)
    expect(h.phase()).toBe('ROUND_COMPLETE')
  })

  it('a tie is forgiven too; a majority "no" rejects', () => {
    const tie = revealAfter({ title: CLOSE_TITLE })
    const [v1, v2] = tie.voters
    const id = votesOf(tie.h)[0]!.voteId
    tie.h.ok({ type: 'VOTE_ANSWER', by: v1!, voteId: id, accept: true })
    tie.h.ok({ type: 'VOTE_ANSWER', by: v2!, voteId: id, accept: false })
    tie.h.next()
    expect(votesOf(tie.h)[0]!.result).toBe('accepted')

    const no = revealAfter({ title: CLOSE_TITLE })
    const noId = votesOf(no.h)[0]!.voteId
    no.h.ok({ type: 'VOTE_ANSWER', by: no.voters[0]!, voteId: noId, accept: false })
    no.h.next()
    expect(votesOf(no.h)[0]).toMatchObject({ result: 'rejected', points: 0 })
    expect(no.h.round().reveal!.roundPoints[no.answerer] ?? 0).toBe(0)
  })

  it('decides as soon as everyone has voted, and a voter may change their mind before that', () => {
    const { h, voters } = revealAfter({ title: CLOSE_TITLE })
    const id = votesOf(h)[0]!.voteId
    const [first, ...rest] = voters
    h.ok({ type: 'VOTE_ANSWER', by: first!, voteId: id, accept: true })
    expect(h.ok({ type: 'VOTE_ANSWER', by: first!, voteId: id, accept: true })).toEqual([]) // repeat: no-op
    h.ok({ type: 'VOTE_ANSWER', by: first!, voteId: id, accept: false })
    for (const v of rest) h.ok({ type: 'VOTE_ANSWER', by: v, voteId: id, accept: false })
    expect(votesOf(h)[0]).toMatchObject({ result: 'rejected', noBy: [first, ...rest] })
    // The reveal goes back to its normal length.
    expect(h.pub().deadline).toBe(h.pub().phaseStartedAt + TIMINGS.trackRevealMs)
    expect(h.err({ type: 'VOTE_ANSWER', by: first!, voteId: id, accept: true })).toBe('DUPLICATE')
  })

  it('refuses votes on your own answer, unknown votes and votes outside the reveal', () => {
    const { h, answerer, voters } = revealAfter({ title: CLOSE_TITLE })
    const id = votesOf(h)[0]!.voteId
    expect(h.err({ type: 'VOTE_ANSWER', by: answerer, voteId: id, accept: true })).toBe('NOT_ELIGIBLE')
    expect(h.err({ type: 'VOTE_ANSWER', by: voters[0]!, voteId: 'nope', accept: true })).toBe('STALE')
    expect(h.err({ type: 'VOTE_ANSWER', by: 'ghost', voteId: id, accept: true })).toBe('PLAYER_NOT_FOUND')
    h.finishRound()
    expect(h.err({ type: 'VOTE_ANSWER', by: voters[0]!, voteId: id, accept: true })).toBe('INVALID_PHASE')
  })

  it('a wrong answer can be disputed once by its author; it needs more yes than no', () => {
    const { h, answerer, voters } = revealAfter({ title: 'Bohemian Rhapsodie Queen live', artist: 'Freddie' })
    expect(votesOf(h)).toEqual([])
    const disputable = h.priv(answerer).disputable
    expect(disputable.map((d) => d.criterion).sort()).toEqual(['artist', 'title'])
    expect(h.priv(voters[0]!).disputable).toEqual([])
    const attemptId = disputable[0]!.attemptId
    expect(h.err({ type: 'DISPUTE_ANSWER', by: voters[0]!, attemptId, criterion: 'artist' })).toBe('NOT_ELIGIBLE')
    h.ok({ type: 'DISPUTE_ANSWER', by: answerer, attemptId, criterion: 'artist' })
    expect(h.err({ type: 'DISPUTE_ANSWER', by: answerer, attemptId, criterion: 'artist' })).toBe('NOT_ELIGIBLE')
    expect(votesOf(h)[0]).toMatchObject({ kind: 'dispute', criterion: 'artist', submitted: 'Freddie', expected: 'Queen' })
    expect(h.pub().deadline).toBe(h.now + TIMINGS.answerVoteMs)
    expect(h.priv(answerer).disputable.map((d) => d.criterion)).toEqual(['title'])

    // Silence does not back a dispute.
    h.next()
    expect(votesOf(h)[0]!.result).toBe('rejected')
  })

  it('a backed dispute books the points (a criterion stolen meanwhile stays with the stealer)', () => {
    const h = new Harness({ settings: { validationMode: 'automatic', stealingEnabled: true } })
    h.start()
    h.toListening(makeTrack(0))
    const [a, b] = h.nonDj()
    h.answerFully(a!, { artist: 'Freddie Mercury' })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    h.answerFully(b!, { artist: 'Queen' })
    h.advance(TIMINGS.answerResultMs)
    while (h.phase() !== 'TRACK_REVEAL') h.next()
    const [d] = h.priv(a!).disputable
    h.ok({ type: 'DISPUTE_ANSWER', by: a!, attemptId: d!.attemptId, criterion: 'artist' })
    const id = votesOf(h)[0]!.voteId
    h.ok({ type: 'VOTE_ANSWER', by: b!, voteId: id, accept: true })
    h.next()
    expect(votesOf(h)[0]).toMatchObject({ result: 'accepted', points: 5 })
    expect(h.round().criteria.find((c) => c.id === 'artist')).toMatchObject({ awardedTo: b })
    expect(h.round().reveal!.roundPoints).toMatchObject({ [a!]: 5, [b!]: 5 })
  })

  it('the DJ decision is final; a DJ who does not decide leaves it to the players', () => {
    const decided = new Harness({ settings: { validationMode: 'dj_review', stealingEnabled: false } })
    decided.start()
    decided.toListening(makeTrack(0))
    const [a] = decided.nonDj()
    decided.answerFully(a!, { title: CLOSE_TITLE })
    const review = decided.priv(decided.dj()).dj!.reviews[0]!
    decided.ok({ type: 'REVIEW_DECISION', by: decided.dj(), reviewId: review.reviewId, accept: false })
    decided.advance(TIMINGS.answerResultMs)
    expect(decided.phase()).toBe('TRACK_REVEAL')
    expect(votesOf(decided)).toEqual([])
    expect(decided.priv(a!).disputable).toEqual([])

    const timedOut = new Harness({ settings: { validationMode: 'dj_review', stealingEnabled: false } })
    timedOut.start()
    timedOut.toListening(makeTrack(0))
    const [p] = timedOut.nonDj()
    timedOut.answerFully(p!, { title: CLOSE_TITLE })
    timedOut.advance(TIMINGS.djReviewTimeoutMs)
    timedOut.advance(TIMINGS.answerResultMs)
    expect(timedOut.phase()).toBe('TRACK_REVEAL')
    expect(votesOf(timedOut)).toEqual([expect.objectContaining({ kind: 'close', criterion: 'title' })])
  })

  it('speed bonus and a wrong-answer penalty are settled when a vote accepts', () => {
    const { h, answerer } = revealAfter(
      { title: CLOSE_TITLE },
      { speedBonus: { enabled: true, maxPoints: 5 }, wrongAnswerPenalty: 3 },
    )
    const attempt = h.round().reveal!.attempts[0]!
    expect(attempt.points).toBe(-3)
    h.next()
    const after = h.round().reveal!.attempts[0]!
    expect(after.verdicts.title).toBe('correct')
    expect(after.points).toBeGreaterThan(10) // 10 + speed bonus, penalty gone
    expect(votesOf(h)[0]!.points).toBe(after.points + 3)
    expect(h.round().reveal!.roundPoints[answerer]).toBe(after.points)
  })

  it('a pause during the reveal keeps the vote open; the timer continues on resume', () => {
    const { h, voters } = revealAfter({ title: CLOSE_TITLE })
    const remaining = h.pub().deadline! - h.now
    h.ok({ type: 'PAUSE', by: 'host' })
    h.advance(60_000)
    expect(votesOf(h)[0]!.result).toBe('open')
    expect(h.err({ type: 'VOTE_ANSWER', by: voters[0]!, voteId: votesOf(h)[0]!.voteId, accept: false })).toBe('INVALID_PHASE')
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.pub().deadline).toBe(h.now + remaining)
  })

  it('the final results include points from a vote in the last round', () => {
    const { h, answerer } = revealAfter({ title: CLOSE_TITLE }, { rounds: 1 })
    h.finishRound()
    expect(h.phase()).toBe('GAME_COMPLETE')
    const results = h.pub().results!
    expect(results.ranking.find((r) => r.playerId === answerer)!.score).toBe(10)
    expect(results.stats.find((st) => st.playerId === answerer)!.correctAnswers).toBe(1)
  })

  it('a near miss of a player who left is not voted on', () => {
    const h = new Harness({ settings: { validationMode: 'automatic', stealingEnabled: false } })
    h.start()
    h.toListening(makeTrack(0))
    const [a] = h.nonDj()
    h.answerFully(a!, { title: CLOSE_TITLE })
    h.ok({ type: 'PLAYER_LEAVE', playerId: a! })
    while (h.phase() !== 'TRACK_REVEAL') h.next()
    expect(votesOf(h)).toEqual([])
  })
})

describe('track facts (D-024)', () => {
  const fact = { text: 'A famous song.', about: 'song' as const, lang: 'en' as const, source: { label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/X' } }

  it('stays hidden until the reveal, and can still arrive during it', () => {
    const h = new Harness({ settings: { validationMode: 'automatic', stealingEnabled: false } })
    h.start()
    h.toListening(makeTrack(0))
    h.ok({ type: 'SET_TRACK_FACT', roundNumber: 1, fact })
    expect(JSON.stringify(h.pub())).not.toContain(fact.text)
    for (const id of h.playerIds) expect(JSON.stringify(h.priv(id))).not.toContain(fact.text)
    h.next()
    expect(h.round().reveal!.fact).toEqual(fact)

    const late = new Harness()
    late.start()
    late.toListening(makeTrack(0))
    late.next()
    expect(late.round().reveal!.fact).toBeNull()
    late.ok({ type: 'SET_TRACK_FACT', roundNumber: 1, fact })
    expect(late.round().reveal!.fact).toEqual(fact)
  })

  it('is refused for another round', () => {
    const h = new Harness()
    h.start()
    h.toListening(makeTrack(0))
    expect(h.err({ type: 'SET_TRACK_FACT', roundNumber: 2, fact })).toBe('STALE')
  })
})


describe('"Ütle valjusti" — answers said out loud (D-024)', () => {
  function aloudReveal(settings: RoomSettingsPatch = {}) {
    const h = new Harness({ settings: { answerStyle: 'aloud', stealingEnabled: true, ...settings } })
    h.start()
    h.toListening(makeTrack(0))
    const [answerer, ...rest] = h.nonDj()
    h.buzzAndAnswerPhase(answerer!)
    h.ok({ type: 'SUBMIT_ANSWER', playerId: answerer!, attemptId: h.priv(answerer!).answer!.attemptId, answer: {} })
    return { h, answerer: answerer!, voters: [...rest, h.dj()] }
  }

  it('goes straight to the reveal (no steal) with one vote per criterion', () => {
    const { h, answerer } = aloudReveal()
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal!.endReason).toBe('answered_aloud')
    expect(h.round().reveal!.votes.map((v) => [v.kind, v.criterion, v.playerId])).toEqual([
      ['aloud', 'title', answerer],
      ['aloud', 'artist', answerer],
      ['aloud', 'year', answerer],
    ])
    expect(h.events('answer_result')).toEqual([])
  })

  it('a criterion counts only when more players vote yes than no', () => {
    const { h, answerer, voters } = aloudReveal()
    const [title, artist] = h.round().reveal!.votes
    for (const v of voters) h.ok({ type: 'VOTE_ANSWER', by: v, voteId: title!.voteId, accept: true })
    h.ok({ type: 'VOTE_ANSWER', by: voters[0]!, voteId: artist!.voteId, accept: true })
    h.ok({ type: 'VOTE_ANSWER', by: voters[1]!, voteId: artist!.voteId, accept: false })
    h.next() // deadline: artist is a tie → wrong; year nobody voted → wrong
    const votes = h.round().reveal!.votes
    expect(votes.map((v) => v.result)).toEqual(['accepted', 'rejected', 'rejected'])
    expect(h.pub().players.find((p) => p.id === answerer)!.score).toBe(10)
  })

  it('timing out without pressing "Valmis" still goes to the vote', () => {
    const h = new Harness({ settings: { answerStyle: 'aloud' } })
    h.start()
    h.toListening(makeTrack(0))
    const [answerer] = h.nonDj()
    h.buzzAndAnswerPhase(answerer!)
    h.next()
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal!.votes).toHaveLength(3)
  })
})

describe('streaks (D-024)', () => {
  it('count rounds in a row with points, keep through own DJ rounds, reset on a miss, announce from 3', () => {
    const h = new Harness({ players: 4, settings: { rounds: 6, djRotation: 'round_robin', validationMode: 'automatic', stealingEnabled: false } })
    h.start()
    const scorer = 'p3'
    const streakOf = (id: string) => h.pub().players.find((p) => p.id === id)!.streak
    const history: number[] = []
    const expected: number[] = []
    let running = 0
    for (let r = 0; r < 4; r++) {
      const track = makeTrack(r)
      h.toListening(track)
      if (h.dj() !== scorer) running++ // the DJ round keeps the streak as it is
      expected.push(running)
      if (h.dj() !== scorer) {
        h.answerFully(scorer, correctAnswer(track))
        h.advance(TIMINGS.answerResultMs)
      } else {
        h.next() // nobody buzzes in the scorer's DJ round
      }
      expect(h.phase()).toBe('TRACK_REVEAL')
      h.next()
      expect(h.phase()).toBe('ROUND_COMPLETE')
      history.push(streakOf(scorer))
      h.finishRound()
    }
    // p3 scores in the three rounds where they are not the DJ; their own DJ round keeps the count.
    expect(history).toEqual(expected)
    expect(history.at(-1)).toBe(3)
    expect(h.events('streak')).toEqual([{ type: 'streak', playerId: scorer, count: 3 }])
    // Everyone else never scored.
    expect(streakOf('p1')).toBe(0)
  })
})
