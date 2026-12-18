import { describe, expect, it } from 'vitest'
import { createSeededRng, shuffle } from '@firstbeat/shared'
import { CLOSE_TITLE, Harness, TIMINGS, correctAnswer, makeTrack } from './harness'

describe('DJ selection and track selection', () => {
  it('announces the DJ, requests suggestions and offers them privately to the DJ only', () => {
    const h = new Harness()
    h.start()
    const req = h.effectsOf('REQUEST_SUGGESTIONS').at(-1)!
    expect(req).toMatchObject({ roundNumber: 1, djId: h.dj(), categoryIds: ['free'], excludeTrackIds: [] })
    expect(h.events('dj_assigned')).toEqual([{ type: 'dj_assigned', playerId: h.dj(), roundNumber: 1 }])
    const tracks = h.suggest()
    const djState = h.priv(h.dj()).dj!
    expect(djState.suggestionsStatus).toBe('ready')
    expect(djState.suggestions.map((t) => t.title)).toEqual(tracks.map((t) => t.title))
    for (const id of h.nonDj()) expect(h.priv(id).dj).toBeNull()
    expect(h.engine.currentSuggestions().map((t) => t.id)).toEqual(tracks.map((t) => t.id))
  })

  it('picks the first DJ uniformly at random among connected players', () => {
    const counts = new Map<string, number>()
    for (let seed = 1; seed <= 200; seed++) {
      const h = new Harness({ seed, players: 4 })
      h.start()
      counts.set(h.dj(), (counts.get(h.dj()) ?? 0) + 1)
    }
    expect([...counts.keys()].sort()).toEqual(['host', 'p1', 'p2', 'p3'])
    for (const c of counts.values()) expect(c).toBeGreaterThan(25)
  })

  it('locks the track, picks a clip and closes the year criterion when the year is unknown', () => {
    const h = new Harness()
    h.start()
    const noYear = makeTrack(5, { originalYear: null, yearSource: 'unknown', yearReliability: 'unsupported' })
    h.toTrackSelection([noYear])
    h.select(noYear)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    const round = h.round()
    expect(round.trackSelected).toBe(true)
    expect(round.autoSelected).toBe(false)
    expect(round.criteria.find((c) => c.id === 'year')!.status).toBe('closed')
    expect(h.events('track_locked').at(-1)).toEqual({ type: 'track_locked', roundNumber: 1, auto: false })
    const clip = h.priv(h.dj()).dj!.clip!
    expect(clip.durationMs).toBe(10_000)
    expect(clip.startMs + clip.durationMs).toBeLessThanOrEqual(noYear.durationMs!)
    expect(h.engine.currentTrack()!.id).toBe(noYear.id)
  })

  it('rejects tracks already played this game', () => {
    const h = new Harness({ settings: { rounds: 3 } })
    h.start()
    const track = h.toListening()
    h.next() // window closes, nobody buzzed
    expect(h.round().reveal?.endReason).toBe('time_expired')
    h.finishRound()
    expect(h.effectsOf('REQUEST_SUGGESTIONS').at(-1)!.excludeTrackIds).toEqual([track.id])
    h.toTrackSelection([track, makeTrack(50)])
    expect(h.priv(h.dj()).dj!.suggestions.map((s) => s.id)).toEqual([makeTrack(50).id])
    expect(h.err({ type: 'SELECT_TRACK', by: h.dj(), roundNumber: 2, track })).toBe('TRACK_ALREADY_PLAYED')
  })

  it('auto-selects a stored suggestion when the DJ runs out of time', () => {
    const h = new Harness()
    h.start()
    const tracks = h.toTrackSelection()
    h.advance(h.settings.trackSelectionTimeSec * 1000)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.round().autoSelected).toBe(true)
    expect(tracks.map((t) => t.id)).toContain(h.engine.currentTrack()!.id)
    expect(h.events('track_locked').at(-1)).toMatchObject({ auto: true })
  })

  it('requests an automatic track when no suggestion is usable, then skips the round if none arrives', () => {
    const h = new Harness({ settings: { rounds: 2 } })
    h.start()
    h.ok({ type: 'SET_SUGGESTIONS', roundNumber: 1, tracks: [], status: 'error' })
    h.advance(TIMINGS.djAnnounceMs)
    expect(h.priv(h.dj()).dj!.suggestionsStatus).toBe('error')
    h.advance(h.settings.trackSelectionTimeSec * 1000)
    const req = h.effectsOf('REQUEST_AUTO_TRACK').at(-1)!
    expect(req).toMatchObject({ roundNumber: 1, djId: h.dj() })
    expect(h.phase()).toBe('TRACK_SELECTION')
    // The server answers with a track → auto-selected.
    const track = makeTrack(7)
    h.ok({ type: 'SELECT_TRACK', by: h.dj(), roundNumber: 1, track })
    expect(h.round().autoSelected).toBe(true)

    // Round 2: no answer at all → the round is skipped and the game moves on.
    const h2 = new Harness({ settings: { rounds: 2 } })
    h2.start()
    h2.toTrackSelection([])
    h2.advance(h2.settings.trackSelectionTimeSec * 1000)
    expect(h2.effectsOf('REQUEST_AUTO_TRACK')).toHaveLength(1)
    h2.advance(TIMINGS.preparePlaybackTimeoutMs)
    expect(h2.phase()).toBe('DJ_SELECTION')
    expect(h2.round().number).toBe(2)
    // SKIP_ROUND by 'system' is accepted only as the answer to the pending REQUEST_AUTO_TRACK.
    h2.toTrackSelection([])
    h2.advance(h2.settings.trackSelectionTimeSec * 1000)
    const pending = h2.effectsOf('REQUEST_AUTO_TRACK').at(-1)!
    expect(h2.err({ type: 'SKIP_ROUND', by: 'system' })).toBe('STALE')
    h2.ok({ type: 'SKIP_ROUND', by: 'system', requestId: pending.requestId })
    expect(h2.phase()).toBe('GAME_COMPLETE')
    expect(h2.pub().results!.roundsPlayed).toBe(0)
  })

  it('a late suggestion delivery resolves a pending automatic-track request', () => {
    const h = new Harness()
    h.start()
    h.advance(TIMINGS.djAnnounceMs)
    h.advance(h.settings.trackSelectionTimeSec * 1000)
    expect(h.effectsOf('REQUEST_AUTO_TRACK')).toHaveLength(1)
    h.ok({ type: 'SET_SUGGESTIONS', roundNumber: 1, tracks: [makeTrack(3)], status: 'ready' })
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.round().autoSelected).toBe(true)
  })
})

describe('playback flow', () => {
  it('routes demo playback to the designated controller (default: host) and opens the buzzer after ready', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    const prepare = h.lastPlayback('prepare')
    expect(prepare.target).toEqual({ kind: 'participant', id: 'host' })
    expect(h.round().buzzer.open).toBe(false)
    expect(h.round().playback.status).toBe('preparing')
    // Reports must come from the controller and reference the command.
    expect(
      h.err({ type: 'PLAYBACK_REPORT', from: 'p1', commandId: prepare.request.commandId, roundNumber: 1, status: 'ready' }),
    ).toBe('NOT_PLAYBACK_CONTROLLER')
    expect(h.err({ type: 'PLAYBACK_REPORT', from: 'host', commandId: 'nope', roundNumber: 1, status: 'ready' })).toBe('STALE')
    h.ok({ type: 'PLAYBACK_REPORT', from: 'host', commandId: prepare.request.commandId, roundNumber: 1, status: 'ready' })
    expect(h.phase()).toBe('COUNTDOWN')
    const play = h.lastPlayback('play')
    expect(play.request).toMatchObject({ action: 'play', atServerTime: h.now + TIMINGS.countdownMs, fromClipMs: 0 })
    expect(h.round().buzzer.open).toBe(false)
    h.advance(TIMINGS.countdownMs)
    expect(h.phase()).toBe('LISTENING')
    const buzzer = h.round().buzzer
    expect(buzzer.open).toBe(true)
    expect(buzzer.closesAt).toBe(h.now + 10_000 + TIMINGS.buzzGraceAfterClipMs)
    expect(buzzer.eligiblePlayerIds).not.toContain(h.dj())
    expect(h.round().playback).toMatchObject({ status: 'playing', positionMs: 0, updatedAt: h.now, isRealAudio: false })
  })

  it('a spectator can be the demo playback controller', () => {
    const h = new Harness()
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: true })
    h.ok({ type: 'SET_PLAYBACK_CONTROLLER', by: 'host', participantId: 'tv' })
    expect(h.engine.getSpectatorState('tv')).toEqual({ spectatorId: 'tv', isPlaybackController: true })
    expect(h.priv('host').isPlaybackController).toBe(false)
    expect(h.pub().playbackSetup.controller).toEqual({ kind: 'participant', id: 'tv', name: '', connected: true })
    expect(h.pub().spectatorCount).toBe(1)
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    expect(h.lastPlayback('prepare').target).toEqual({ kind: 'participant', id: 'tv' })
    h.playClip()
    expect(h.phase()).toBe('LISTENING')
  })

  it('manual mode routes playback to the DJ and spotify mode to the server', () => {
    const manual = new Harness({ settings: { playbackMode: 'manual' } })
    manual.start()
    manual.toTrackSelection()
    manual.select(manual.engine.currentSuggestions()[0]!)
    expect(manual.lastPlayback('prepare').target).toEqual({ kind: 'participant', id: manual.dj() })
    expect(manual.priv(manual.dj()).isPlaybackController).toBe(true)
    expect(manual.pub().playbackSetup.controller).toEqual({ kind: 'dj' })
    expect(manual.pub().deadline).toBe(manual.now + TIMINGS.prepareManualTimeoutMs)
    manual.playClip()

    const spotify = new Harness({ settings: { playbackMode: 'spotify' } })
    expect(spotify.pub().canStart.blockers).toEqual(['PLAYBACK_NOT_READY'])
    expect(spotify.err({ type: 'START_GAME', by: 'host' })).toBe('PROVIDER_UNAVAILABLE')
    spotify.ok({ type: 'PROVIDER_STATUS', status: 'ready' })
    spotify.start()
    spotify.toTrackSelection()
    spotify.select(spotify.engine.currentSuggestions()[0]!)
    expect(spotify.lastPlayback('prepare').target).toEqual({ kind: 'server' })
    spotify.playClip()
    expect(spotify.round().playback.isRealAudio).toBe(true)
  })

  it('prepare timeout and error reports enter RECOVERING(playback_error); host can retry', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    h.advance(TIMINGS.preparePlaybackTimeoutMs)
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'playback_error', suspendedPhase: 'PREPARING_PLAYBACK' })
    expect(h.round().playback.errorCode).toBe('prepare_timeout')
    expect(h.engine.nextDeadline()).toBeNull()
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.report('error').ok).toBe(true)
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'playback_error' })
    h.ok({ type: 'RESUME', by: 'host' })
    h.playClip()
  })

  it('a late ready report clears a prepare timeout automatically', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    h.advance(TIMINGS.preparePlaybackTimeoutMs)
    expect(h.phase()).toBe('RECOVERING')
    expect(h.report('ready').ok).toBe(true)
    expect(h.phase()).toBe('COUNTDOWN')
  })

  it('missing "playing" report after the scheduled start → RECOVERING, then resumes the same window (unheard time not consumed)', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    h.report('ready')
    h.advance(TIMINGS.countdownMs)
    expect(h.phase()).toBe('LISTENING')
    const closesAt = h.round().buzzer.closesAt!
    h.advance(TIMINGS.playbackStartTimeoutMs)
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'playback_error', suspendedPhase: 'LISTENING' })
    expect(h.lastPlayback().request.action).toBe('pause')
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    h.report('ready')
    expect(h.phase()).toBe('COUNTDOWN')
    // Nothing was heard: the clip resumes from its start and the whole window is still available.
    const resume = h.lastPlayback('resume')
    expect(resume.request).toMatchObject({ fromClipMs: 0 })
    h.advance(TIMINGS.countdownMs)
    expect(h.phase()).toBe('LISTENING')
    expect(h.round().buzzer.closesAt! - h.now).toBe(15_000)
    expect(closesAt).toBeGreaterThan(0)
  })
})

describe('buzzing', () => {
  it('arbitrates simultaneous buzzes through the engine: first processed wins, others learn the winner', () => {
    const rng = createSeededRng(7)
    for (let i = 0; i < 40; i++) {
      const h = new Harness({ players: 8, seed: i + 1 })
      h.start()
      h.toListening()
      const order = shuffle(rng, h.nonDj())
      const windowId = h.round().buzzer.windowId!
      const results = order.map((p) => h.cmd({ type: 'BUZZ', playerId: p, windowId, buzzId: `b-${p}` }))
      expect(results.filter((r) => r.ok)).toHaveLength(1)
      expect(results[0]!.ok).toBe(true)
      for (const r of results.slice(1)) {
        expect(r).toEqual({ ok: false, error: { code: 'BUZZER_LOCKED', message: `winner:${order[0]}` } })
      }
      expect(h.phase()).toBe('BUZZ_LOCKED')
      expect(h.round().activeBuzz!.playerId).toBe(order[0])
      expect(h.round().answeringPlayerId).toBe(order[0])
      expect(h.events('buzz_accepted')).toHaveLength(1)
      expect(h.lastPlayback().request.action).toBe('pause')
    }
  })

  it('the DJ cannot buzz; disconnected players cannot buzz; mid-game joiners wait for the next window', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const dj = h.dj()
    expect(h.buzz(dj)).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } })
    expect(h.priv(dj)).toMatchObject({ canBuzz: false, buzzBlockedReason: 'is_dj' })
    // (not the host: the host is the demo playback controller)
    const [a, b] = h.nonDj().filter((id) => id !== 'host')
    h.setConnected(a!, false)
    expect(h.buzz(a!)).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } })
    expect(h.round().buzzer.eligiblePlayerIds).not.toContain(a)
    h.join('late')
    expect(h.priv('late')).toMatchObject({ canBuzz: false, buzzBlockedReason: 'not_open' })
    expect(h.buzz('late')).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } })
    expect(h.priv(b!)).toMatchObject({ canBuzz: true, buzzBlockedReason: null })
    h.answerFully(b!, { title: 'wrong wrong wrong' })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    expect(h.round().buzzer.eligiblePlayerIds).toContain('late')
    expect(h.priv(b!)).toMatchObject({ canBuzz: false, buzzBlockedReason: 'already_buzzed' })
  })

  it('rejects buzzes for a stale window, after the window ends and rate-limits spam', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a] = h.nonDj()
    expect(h.cmd({ type: 'BUZZ', playerId: a!, windowId: 'old-window', buzzId: 'x1' })).toMatchObject({
      ok: false,
      error: { code: 'BUZZER_CLOSED', message: 'STALE_WINDOW' },
    })
    for (let i = 2; i <= 5; i++) h.cmd({ type: 'BUZZ', playerId: a!, windowId: 'old-window', buzzId: `x${i}` })
    expect(h.buzz(a!)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } })
    h.now = h.round().buzzer.closesAt! // tick not yet processed
    expect(h.buzz(a!)).toMatchObject({ ok: false, error: { code: 'BUZZER_CLOSED' } })
  })

  it('closes the window when nobody buzzes → TRACK_REVEAL (time_expired)', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    h.next()
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal!.endReason).toBe('time_expired')
    // The song plays on during the reveal (D-024) …
    expect(h.lastPlayback().request).toMatchObject({ action: 'play_on', fromClipMs: h.round().clipDurationMs })
    expect(h.round().playback.status).toBe('playing')
    // … and fades out when the next round starts.
    h.finishRound()
    expect(h.lastPlayback('stop').request).toMatchObject({ action: 'stop', fadeOut: true, roundNumber: 1 })
  })

  it('a song paused by a buzz plays on from that spot at the reveal; the last round fades out at game end', () => {
    const h = new Harness({ settings: { rounds: 1, stealingEnabled: false } })
    h.start()
    h.toListening()
    h.advance(3_000)
    const [a] = h.nonDj()
    h.answerFully(a!, { title: 'nope' })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('TRACK_REVEAL')
    const playOn = h.lastPlayback('play_on').request
    expect(playOn).toMatchObject({ fromClipMs: 3_000 })
    expect(playOn).toMatchObject({ atServerTime: h.now + TIMINGS.playbackLeadMs })
    h.finishRound()
    expect(h.phase()).toBe('GAME_COMPLETE')
    expect(h.lastPlayback('stop').request).toMatchObject({ fadeOut: true })
  })

})

describe('answering, validation and steals', () => {
  it('times out an unanswered attempt as an empty submission', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a] = h.nonDj()
    h.buzzAndAnswerPhase(a!)
    h.advance(h.settings.answerTimeSec * 1000)
    expect(h.phase()).toBe('ANSWER_VALIDATION')
    expect(h.round().attempts[0]).toMatchObject({ playerId: a, points: 0 })
    expect(h.events('answer_result').at(-1)).toMatchObject({ playerId: a, points: 0 })
  })

  it('ignores fields for criteria that were not offered and never re-awards awarded criteria', () => {
    const h = new Harness()
    h.start()
    const track = h.toListening()
    const [a, b] = h.nonDj()
    h.answerFully(a!, { title: track.title })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    h.buzzAndAnswerPhase(b!)
    expect(h.priv(b!).answer!.criteria).toEqual(['artist', 'year'])
    h.submit(b!, correctAnswer(track)) // includes the title, which was not offered
    const attempt = h.round().attempts[1]!
    expect(Object.keys(attempt.verdicts).sort()).toEqual(['artist', 'year'])
    expect(h.round().criteria.find((c) => c.id === 'title')!.awardedTo).toBe(a)
    expect(h.priv(b!).myAttempts[0]!.answer).toEqual({ artist: track.artists[0], year: String(track.originalYear) })
    expect(h.pub().players.find((p) => p.id === b)!.score).toBe(10)
  })

  it('steals with partial answers until every criterion is resolved', () => {
    const h = new Harness({ players: 5 })
    h.start()
    const track = h.toListening()
    const [a, b, c] = h.nonDj()
    h.answerFully(a!, { title: track.title }) // title
    h.advance(TIMINGS.answerResultMs)
    h.answerFully(b!, { year: String(track.originalYear) }) // year (steal 1)
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    expect(h.events('steal_opened').at(-1)).toMatchObject({ criteria: ['artist'] })
    h.answerFully(c!, { artist: track.artists[0] }) // artist (steal 2)
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal!.endReason).toBe('all_resolved')
    expect(h.round().reveal!.roundPoints).toEqual({ [a!]: 10, [b!]: 5, [c!]: 5 })
  })

  it('resumes playback for the steal from the paused clip position', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    h.advance(4_000)
    const [a] = h.nonDj()
    h.answerFully(a!, { title: 'nothing like it' })
    const pausedAt = h.round().playback.positionMs
    expect(pausedAt).toBe(4_000)
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    const resume = h.lastPlayback('resume')
    expect(resume.request).toMatchObject({ atServerTime: h.now + TIMINGS.playbackLeadMs, fromClipMs: 4_000 })
    expect(h.round().buzzer.closesAt).toBe(h.now + TIMINGS.playbackLeadMs + 6_000 + TIMINGS.buzzGraceAfterClipMs)
  })

  it('uses the minimum steal window when the clip is over', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    h.advance(12_000) // clip (10 s) over, grace running
    const [a] = h.nonDj()
    h.answerFully(a!, { title: 'nope' })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    expect(h.round().buzzer.closesAt).toBe(h.now + TIMINGS.stealMinWindowMs)
    expect(h.lastPlayback().request.action).toBe('pause')
  })

  it('without stealing, or without eligible players, the round is revealed', () => {
    const h = new Harness({ settings: { stealingEnabled: false } })
    h.start()
    h.toListening()
    h.answerFully(h.nonDj()[0]!, { title: 'nope' })
    h.advance(TIMINGS.answerResultMs)
    expect(h.round().reveal!.endReason).toBe('no_eligible_players')

    const two = new Harness({ players: 2 })
    two.start()
    two.toListening()
    two.answerFully(two.nonDj()[0]!, { title: 'nope' })
    two.advance(TIMINGS.answerResultMs)
    expect(two.phase()).toBe('TRACK_REVEAL')
    expect(two.round().reveal!.endReason).toBe('no_eligible_players')
  })

  it('rebuzzAfterWrong lets a wrong player steal only the criteria they did not miss', () => {
    const h = new Harness({ players: 2, settings: { rebuzzAfterWrong: true } })
    h.start()
    const track = h.toListening()
    const [a] = h.nonDj()
    h.answerFully(a!, { title: 'wrong title here', artist: track.artists[0] })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    expect(h.round().buzzer.eligiblePlayerIds).toEqual([a])
    h.buzzAndAnswerPhase(a!)
    expect(h.priv(a!).answer!.criteria).toEqual(['year'])
    h.submit(a!, { year: '1800' })
    h.advance(TIMINGS.answerResultMs)
    // Now every open criterion (title, year) was missed by the only guesser.
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal!.endReason).toBe('no_eligible_players')
  })

  it('automatic validation rejects close answers', () => {
    const h = new Harness({ settings: { validationMode: 'automatic' } })
    h.start()
    h.toListening(makeTrack(0))
    const [a] = h.nonDj()
    h.answerFully(a!, { title: CLOSE_TITLE })
    expect(h.round().attempts[0]!.verdicts.title).toBe('incorrect')
    expect(h.priv(h.dj()).dj!.reviews).toEqual([])
  })

  it('DJ review: accept awards the criterion, timeout rejects, absent DJ rejects immediately', () => {
    const accept = new Harness({ settings: { validationMode: 'dj_review' } })
    accept.start()
    accept.toListening(makeTrack(0))
    const [a] = accept.nonDj()
    accept.answerFully(a!, { title: CLOSE_TITLE })
    const pub = accept.round()
    expect(pub.attempts[0]).toMatchObject({ pendingReview: true, points: 0 })
    expect(JSON.stringify(accept.pub())).not.toContain(CLOSE_TITLE)
    const reviews = accept.priv(accept.dj()).dj!.reviews
    expect(reviews).toHaveLength(1)
    expect(reviews[0]).toMatchObject({ playerId: a, criterion: 'title', submitted: CLOSE_TITLE, expected: 'Bohemian Rhapsody' })
    expect(reviews[0]!.deadline).toBe(accept.now + TIMINGS.djReviewTimeoutMs)
    expect(accept.err({ type: 'REVIEW_DECISION', by: a!, reviewId: reviews[0]!.reviewId, accept: true })).toBe('NOT_DJ')
    accept.ok({ type: 'REVIEW_DECISION', by: accept.dj(), reviewId: reviews[0]!.reviewId, accept: true })
    expect(accept.round().attempts[0]).toMatchObject({ pendingReview: false, verdicts: { title: 'correct' }, points: 10 })
    expect(accept.pub().deadline).toBe(accept.now + TIMINGS.answerResultMs)

    const timeout = new Harness({ settings: { validationMode: 'dj_review' } })
    timeout.start()
    timeout.toListening(makeTrack(0))
    const [b] = timeout.nonDj()
    timeout.answerFully(b!, { title: CLOSE_TITLE })
    timeout.advance(TIMINGS.djReviewTimeoutMs)
    expect(timeout.round().attempts[0]).toMatchObject({ verdicts: { title: 'incorrect' }, points: 0 })
    expect(timeout.phase()).toBe('ANSWER_VALIDATION')

    const absent = new Harness({ settings: { validationMode: 'dj_review' } })
    absent.start()
    absent.toListening(makeTrack(0))
    const [c] = absent.nonDj()
    absent.answerFully(c!, { title: CLOSE_TITLE })
    absent.setConnected(absent.dj(), false)
    expect(absent.round().attempts[0]).toMatchObject({ verdicts: { title: 'incorrect' }, pendingReview: false })
  })

  it('applies speed bonus and wrong-answer penalty via the scoring engine (scores never below 0)', () => {
    const h = new Harness({ settings: { speedBonus: { enabled: true, maxPoints: 5 }, wrongAnswerPenalty: 3 } })
    h.start()
    const track = h.toListening()
    h.advance(2_000)
    const [a, b] = h.nonDj()
    h.answerFully(a!, { title: 'wrong one' })
    expect(h.round().attempts[0]).toMatchObject({ penalty: 3, points: -3 })
    expect(h.pub().players.find((p) => p.id === a)!.score).toBe(0)
    h.advance(TIMINGS.answerResultMs)
    h.answerFully(b!, { title: track.title })
    expect(h.round().attempts[1]).toMatchObject({ speedBonus: 0, points: 10 }) // bonus only on the first buzz

    const fast = new Harness({ settings: { speedBonus: { enabled: true, maxPoints: 5 } } })
    fast.start()
    const t2 = fast.toListening()
    fast.advance(2_000)
    fast.answerFully(fast.nonDj()[0]!, { title: t2.title })
    expect(fast.round().attempts[0]).toMatchObject({ speedBonus: 4, points: 14 })
    expect(fast.round().activeBuzz!.reactionMs).toBe(2_000)
  })
})
