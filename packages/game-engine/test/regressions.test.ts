/**
 * Regression tests for the verified review findings (engine side). Each block names the finding it
 * guards against; every scenario failed before the corresponding fix.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_ROOM_SETTINGS, TIMING, applySettingsPatch, createSeededRng } from '@firstbeat/shared'
import { createRoomEngine, type EngineCommand } from '../src'
import { CLOSE_TITLE, Harness, TIMINGS, correctAnswer, makeTrack } from './harness'

function startWithDj(h: Harness, wanted: (dj: string) => boolean): void {
  for (let i = 0; i < 50; i++) {
    h.start()
    if (wanted(h.dj())) return
    h.ok({ type: 'END_GAME', by: h.pub().hostId })
    h.ok({ type: 'RETURN_TO_LOBBY', by: h.pub().hostId })
  }
  throw new Error('no suitable DJ')
}

function snapshotJson(h: Harness): string {
  return JSON.stringify(h.engine.snapshot())
}

/** TRACK_SELECTION without usable suggestions, timer expired → REQUEST_AUTO_TRACK pending. */
function awaitAutoTrack(h: Harness) {
  h.start()
  h.toTrackSelection([])
  h.advance(h.settings.trackSelectionTimeSec * 1000)
  const req = h.effectsOf('REQUEST_AUTO_TRACK').at(-1)
  if (!req) throw new Error('no REQUEST_AUTO_TRACK')
  expect(h.phase()).toBe('TRACK_SELECTION')
  return req
}

describe('finding 1: junk buzzes cannot grow the state', () => {
  it('10k junk buzzes while PAUSED leave the state (and version) untouched', () => {
    const h = new Harness({ players: 6 })
    h.start()
    h.toListening()
    const windowId = h.round().buzzer.windowId!
    const players = h.nonDj()
    h.ok({ type: 'PAUSE', by: 'host' })
    const before = snapshotJson(h)
    const version = h.engine.version()
    for (let i = 0; i < 10_000; i++) {
      h.now += 7
      const r = h.engine.handle(
        {
          type: 'BUZZ',
          playerId: players[i % players.length]!,
          windowId: i % 3 === 0 ? windowId : `junk-window-${i}`,
          buzzId: `junk-${i}-${'z'.repeat(120)}`,
        },
        h.now,
      )
      expect(r.ok).toBe(false)
    }
    expect(snapshotJson(h)).toBe(before)
    expect(h.engine.version()).toBe(version)
  })

  it('the same holds while RECOVERING and after the window was won', () => {
    const h = new Harness({ players: 5 })
    startWithDj(h, (dj) => dj !== 'host')
    h.toListening()
    const windowId = h.round().buzzer.windowId!
    const [a, b] = h.nonDj().filter((id) => id !== 'host')
    h.setConnected('host', false) // demo controller lost → RECOVERING
    expect(h.phase()).toBe('RECOVERING')
    const recovering = snapshotJson(h)
    for (let i = 0; i < 2_000; i++) {
      h.now += 3
      h.engine.handle({ type: 'BUZZ', playerId: a!, windowId, buzzId: `r-${i}` }, h.now)
    }
    expect(snapshotJson(h)).toBe(recovering)

    const g = new Harness({ players: 5 })
    g.start()
    g.toListening()
    const [x, y] = g.nonDj()
    const w = g.round().buzzer.windowId!
    expect(g.buzz(x!).ok).toBe(true)
    const locked = snapshotJson(g)
    for (let i = 0; i < 2_000; i++) {
      g.now += 3
      const r = g.engine.handle({ type: 'BUZZ', playerId: y!, windowId: w, buzzId: `l-${i}` }, g.now)
      expect(r).toEqual({ ok: false, error: { code: 'BUZZER_LOCKED', message: `winner:${x}` } })
    }
    expect(snapshotJson(g)).toBe(locked)
    void b
  })

  it('junk buzzes during an open window keep the bookkeeping bounded', () => {
    const h = new Harness({ players: 6 })
    h.start()
    h.toListening()
    h.join('late') // not in the eligible set of this window
    const windowId = h.round().buzzer.windowId!
    const players = [...h.nonDj().filter((id) => id !== 'late')]
    const before = snapshotJson(h).length
    for (let i = 0; i < 10_000; i++) {
      // Stale windows from eligible players, and the current window from an ineligible joiner.
      const stale = i % 2 === 0
      h.engine.handle(
        {
          type: 'BUZZ',
          playerId: stale ? players[i % players.length]! : 'late',
          windowId: stale ? `junk-${i}` : windowId,
          buzzId: `junk-${i}-${'q'.repeat(120)}`,
        },
        h.now + Math.floor(i / 2),
      )
    }
    expect(h.phase()).toBe('LISTENING')
    expect(snapshotJson(h).length - before).toBeLessThan(4_000)
  })
})

describe('finding 2: a restored room never fast-forwards through the downtime', () => {
  const scenarios: Array<[string, (h: Harness) => void]> = [
    ['LISTENING', (h) => void h.toListening()],
    [
      'ANSWERING',
      (h) => {
        const track = h.toListening()
        const [a, b] = h.nonDj()
        h.answerFully(a!, { title: track.title })
        h.advance(TIMINGS.answerResultMs)
        h.buzzAndAnswerPhase(b!)
      },
    ],
    [
      'ANSWER_VALIDATION (pending DJ review)',
      (h) => {
        h.toListening(makeTrack(0))
        const [a] = h.nonDj()
        h.answerFully(a!, { title: CLOSE_TITLE })
        expect(h.priv(h.dj()).dj!.reviews).toHaveLength(1)
      },
    ],
  ]
  for (const [name, setup] of scenarios) {
    it(`snapshot in ${name}, restored 10 minutes later → RECOVERING(server_restart) over TRACK_SELECTION`, () => {
      const h = new Harness({ settings: { validationMode: 'dj_review', rounds: 3 } })
      h.start()
      setup(h)
      const roundNumber = h.round().number
      const dj = h.dj()
      const scores = h.pub().players.map((p) => [p.id, p.score])
      h.restore()
      h.now += 10 * 60_000
      // A stray tick before RECOVER_AFTER_RESTART is harmless; other commands are refused.
      expect(h.engine.nextDeadline()).toBeNull()
      expect(h.tick()).toEqual([])
      expect(h.err({ type: 'PLAYER_CONNECTION', playerId: dj, connected: false })).toBe('INVALID_PHASE')
      h.ok({ type: 'RECOVER_AFTER_RESTART' })
      expect(h.pub()).toMatchObject({
        phase: 'RECOVERING',
        recoveryReason: 'server_restart',
        suspendedPhase: 'TRACK_SELECTION',
        deadline: null,
      })
      expect(h.round()).toMatchObject({ number: roundNumber, djId: dj, trackSelected: false, attempts: [] })
      expect(h.pub().players.map((p) => [p.id, p.score])).toEqual(scores)
      expect(h.pub().players.every((p) => !p.connected)).toBe(true)
      expect(h.effectsOf('GAME_FINISHED')).toHaveLength(0)
      expect(h.engine.nextDeadline()).toBeNull()
      h.advance(60_000)
      expect(h.phase()).toBe('RECOVERING')
      expect(h.pub().players.map((p) => [p.id, p.score])).toEqual(scores)
    })
  }

  it('after the restart the resumed TRACK_SELECTION gets a fresh DJ grace (no back-dated cascade)', () => {
    const h = new Harness({ settings: { rounds: 3 } })
    startWithDj(h, (dj) => dj !== 'host')
    h.toListening()
    const dj = h.dj()
    h.restore()
    h.now += 5 * 60_000
    h.ok({ type: 'RECOVER_AFTER_RESTART' })
    h.suggest()
    h.advance(60_000)
    h.setConnected('host', true)
    h.ok({ type: 'RESUME', by: 'host' })
    h.tick()
    expect(h.pub()).toMatchObject({ phase: 'TRACK_SELECTION', deadline: h.now + h.settings.trackSelectionTimeSec * 1000 })
    expect(h.dj()).toBe(dj)
    expect(h.engine.nextDeadline()).toBe(h.now + TIMINGS.djDisconnectGraceMs)
    h.advance(TIMINGS.djDisconnectGraceMs)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.pub().deadline).toBe(h.now + TIMINGS.preparePlaybackTimeoutMs)
  })
})

describe('finding 3: DJ grace counts only active TRACK_SELECTION time', () => {
  it('manual mode: DJ offline, paused for a minute, resumed → the round is not abandoned', () => {
    const h = new Harness({ settings: { playbackMode: 'manual', rounds: 3 } })
    h.start()
    h.toTrackSelection([])
    const dj = h.dj()
    h.setConnected(dj, false)
    h.advance(2_000)
    h.ok({ type: 'PAUSE', by: 'host' })
    h.advance(60_000)
    h.ok({ type: 'RESUME', by: 'host' })
    h.tick()
    expect(h.pub()).toMatchObject({ phase: 'TRACK_SELECTION', round: { number: 1, djId: dj } })
    expect(h.engine.nextDeadline()).toBe(h.now + TIMINGS.djDisconnectGraceMs)
    h.advance(TIMINGS.djDisconnectGraceMs)
    expect(h.phase()).toBe('TRACK_SELECTION')
    expect(h.dj()).not.toBe(dj)
    expect(h.round().number).toBe(1)
    expect(h.pub().deadline).toBe(h.now + h.settings.trackSelectionTimeSec * 1000)
  })

  it('demo mode: DJ offline, paused, resumed → auto-pick only after a fresh grace', () => {
    const h = new Harness({ settings: { rounds: 3 } })
    startWithDj(h, (dj) => dj !== 'host')
    h.toTrackSelection()
    h.setConnected(h.dj(), false)
    h.advance(1_000)
    h.ok({ type: 'PAUSE', by: 'host' })
    h.advance(120_000)
    h.ok({ type: 'RESUME', by: 'host' })
    h.tick()
    expect(h.phase()).toBe('TRACK_SELECTION')
    h.advance(TIMINGS.djDisconnectGraceMs - 1)
    expect(h.phase()).toBe('TRACK_SELECTION')
    h.advance(1)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.round().autoSelected).toBe(true)
    expect(h.pub().deadline).toBe(h.now + TIMINGS.preparePlaybackTimeoutMs)
  })

  it('manual mode: DJ leaves while PAUSED in LISTENING → RESUME gives the DJ a full grace in RECOVERING(dj_lost)', () => {
    const h = new Harness({ settings: { playbackMode: 'manual', rounds: 3 } })
    h.start()
    h.toListening()
    const dj = h.dj()
    h.ok({ type: 'PAUSE', by: 'host' })
    h.setConnected(dj, false)
    h.advance(90_000)
    h.ok({ type: 'RESUME', by: 'host' })
    h.tick()
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'dj_lost', round: { number: 1, djId: dj } })
    expect(h.engine.nextDeadline()).toBe(h.now + TIMINGS.djDisconnectGraceMs)
    h.advance(TIMINGS.djDisconnectGraceMs)
    expect(h.pub()).toMatchObject({ phase: 'TRACK_SELECTION', round: { number: 1 } })
    expect(h.dj()).not.toBe(dj)
    expect(h.pub().deadline).toBe(h.now + h.settings.trackSelectionTimeSec * 1000)
  })

  it('a deadline is never processed before the current phase started', () => {
    const h = new Harness()
    startWithDj(h, (dj) => dj !== 'host')
    h.toTrackSelection()
    h.ok({ type: 'PAUSE', by: 'host' })
    h.setConnected('host', false) // host grace runs while paused
    h.advance(TIMINGS.hostDisconnectGraceMs)
    expect(h.pub().hostId).not.toBe('host')
    expect(h.events('host_changed').length).toBeGreaterThan(0)
    expect(h.phase()).toBe('PAUSED')
  })
})

describe('finding 4: server replies are correlated by requestId and survive a pause', () => {
  it('REQUEST_SUGGESTIONS / REQUEST_AUTO_TRACK carry a unique requestId and the game number', () => {
    const h = new Harness()
    const req = awaitAutoTrack(h)
    const sug = h.effectsOf('REQUEST_SUGGESTIONS').at(-1)!
    expect(sug).toMatchObject({ gameNumber: 1, roundNumber: 1 })
    expect(typeof sug.requestId).toBe('string')
    expect(req).toMatchObject({ gameNumber: 1, roundNumber: 1, djId: h.dj() })
    expect(typeof req.requestId).toBe('string')
    expect(req.requestId).not.toBe(sug.requestId)
  })

  it('SELECT_TRACK reply arriving while PAUSED is stored and applied on RESUME', () => {
    const h = new Harness()
    const req = awaitAutoTrack(h)
    h.ok({ type: 'PAUSE', by: 'host' })
    const track = makeTrack(77)
    h.ok({ type: 'SELECT_TRACK', by: req.djId, roundNumber: req.roundNumber, track, requestId: req.requestId })
    expect(h.pub()).toMatchObject({ phase: 'PAUSED', suspendedPhase: 'TRACK_SELECTION' })
    expect(h.round().trackSelected).toBe(false)
    h.advance(5 * 60_000)
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.engine.currentTrack()!.id).toBe(track.id)
    expect(h.round().autoSelected).toBe(true)
    // A repeated reply for the same request is stale now.
    expect(
      h.err({ type: 'SELECT_TRACK', by: req.djId, roundNumber: req.roundNumber, track: makeTrack(78), requestId: req.requestId }),
    ).toBe('STALE')
  })

  it('a system SKIP_ROUND reply arriving while PAUSED is applied on RESUME', () => {
    const h = new Harness({ settings: { rounds: 3 } })
    const req = awaitAutoTrack(h)
    h.ok({ type: 'PAUSE', by: 'host' })
    expect(h.err({ type: 'SKIP_ROUND', by: 'system' })).toBe('STALE')
    expect(h.err({ type: 'SKIP_ROUND', by: 'system', requestId: 'other' })).toBe('STALE')
    h.ok({ type: 'SKIP_ROUND', by: 'system', requestId: req.requestId })
    expect(h.pub()).toMatchObject({ phase: 'PAUSED', suspendedPhase: 'TRACK_SELECTION', round: { number: 1 } })
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.pub()).toMatchObject({ phase: 'DJ_SELECTION', round: { number: 2 } })
  })

  it('replies for another request, an earlier round or an earlier game are STALE', () => {
    const h = new Harness({ settings: { rounds: 2 } })
    const req = awaitAutoTrack(h)
    const oldSuggestions = h.effectsOf('REQUEST_SUGGESTIONS').at(-1)!
    expect(
      h.err({ type: 'SELECT_TRACK', by: req.djId, roundNumber: 1, track: makeTrack(5), requestId: 'not-the-request' }),
    ).toBe('STALE')
    // The game ends and a new one starts: round numbers restart at 1.
    h.ok({ type: 'END_GAME', by: 'host' })
    h.ok({ type: 'PLAY_AGAIN', by: 'host' })
    expect(h.pub()).toMatchObject({ gameNumber: 2, round: { number: 1 } })
    expect(
      h.err({ type: 'SET_SUGGESTIONS', roundNumber: 1, requestId: oldSuggestions.requestId, tracks: [makeTrack(9)], status: 'ready' }),
    ).toBe('STALE')
    h.advance(TIMINGS.djAnnounceMs)
    expect(h.phase()).toBe('TRACK_SELECTION')
    expect(
      h.err({ type: 'SELECT_TRACK', by: h.dj(), roundNumber: 1, track: makeTrack(6), requestId: req.requestId }),
    ).toBe('STALE')
    expect(h.err({ type: 'SKIP_ROUND', by: 'system', requestId: req.requestId })).toBe('STALE')
    expect(h.pub()).toMatchObject({ phase: 'TRACK_SELECTION', gameNumber: 2, round: { number: 1, trackSelected: false } })
  })
})

describe('finding 5: a play-start timeout does not consume unheard clip time', () => {
  it('freezes at the anchor clip position and keeps the whole buzz window', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    h.report('ready')
    h.advance(TIMINGS.countdownMs)
    const window = h.round().buzzer
    const windowMs = window.closesAt! - h.now
    h.advance(TIMINGS.playbackStartTimeoutMs)
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'playback_error' })
    expect(h.round().playback.positionMs).toBe(0)
    h.ok({ type: 'RESUME', by: 'host' })
    h.report('ready')
    expect(h.lastPlayback('resume').request).toMatchObject({ fromClipMs: 0 })
    h.advance(TIMINGS.countdownMs)
    expect(h.round().buzzer.closesAt! - h.now).toBe(windowMs)
    h.report('playing', 'resume')
    h.advance(1_500)
    expect(h.buzz(h.nonDj()[0]!).ok).toBe(true)
    expect(h.round().activeBuzz!.reactionMs).toBe(1_500)
  })

  it('an error report for the play command does not count the unheard time either', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    h.report('ready')
    h.advance(TIMINGS.countdownMs)
    h.advance(1_000)
    expect(h.report('error', 'play').ok).toBe(true)
    expect(h.phase()).toBe('RECOVERING')
    h.ok({ type: 'RESUME', by: 'host' })
    h.report('ready')
    expect(h.lastPlayback('resume').request).toMatchObject({ fromClipMs: 0 })
  })
})

describe('finding 6: an answering player who leaves during a DJ review never gets awarded', () => {
  it('pending reviews are closed, nothing is awarded to the leaver and the criteria stay open for steals', () => {
    const h = new Harness({ players: 4, settings: { validationMode: 'dj_review' } })
    startWithDj(h, (dj) => dj !== 'host')
    const track = h.toListening(makeTrack(0))
    const [a] = h.nonDj().filter((id) => id !== 'host')
    h.answerFully(a!, { title: CLOSE_TITLE, artist: track.artists[0] })
    const review = h.priv(h.dj()).dj!.reviews[0]!
    expect(review).toMatchObject({ playerId: a, criterion: 'title' })
    h.ok({ type: 'KICK', by: 'host', playerId: a! })
    expect(h.priv(h.dj()).dj!.reviews).toEqual([])
    expect(h.err({ type: 'REVIEW_DECISION', by: h.dj(), reviewId: review.reviewId, accept: true })).not.toBe('INTERNAL')
    const criteria = h.round().criteria
    expect(criteria.find((c) => c.id === 'title')).toMatchObject({ status: 'open', awardedTo: null })
    expect(criteria.find((c) => c.id === 'artist')).toMatchObject({ status: 'open', awardedTo: null })
    expect(criteria.some((c) => c.awardedTo === a)).toBe(false)
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    expect(h.events('steal_opened').at(-1)).toMatchObject({ criteria: ['title', 'artist', 'year'] })
  })

  it('a PLAYER_LEAVE during the review behaves the same', () => {
    const h = new Harness({ players: 4, settings: { validationMode: 'dj_review' } })
    startWithDj(h, (dj) => dj !== 'host')
    h.toListening(makeTrack(0))
    const [a] = h.nonDj().filter((id) => id !== 'host')
    h.answerFully(a!, { title: CLOSE_TITLE })
    const review = h.priv(h.dj()).dj!.reviews[0]!
    h.ok({ type: 'PLAYER_LEAVE', playerId: a! })
    // A late DJ decision cannot award the criterion to the player who left.
    h.cmd({ type: 'REVIEW_DECISION', by: h.dj(), reviewId: review.reviewId, accept: true })
    expect(h.round().criteria.find((c) => c.id === 'title')).toMatchObject({ status: 'open', awardedTo: null })
    expect(h.round().attempts[0]).toMatchObject({ playerId: a, points: 0, pendingReview: false })
  })
})

describe('finding 7: spectator removal', () => {
  it('SPECTATOR_LEAVE of the demo controller reverts the controller to the host', () => {
    const h = new Harness()
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: true })
    h.ok({ type: 'SET_PLAYBACK_CONTROLLER', by: 'host', participantId: 'tv' })
    expect(h.priv('host').isPlaybackController).toBe(false)
    h.ok({ type: 'SPECTATOR_LEAVE', spectatorId: 'tv' })
    expect(h.priv('host').isPlaybackController).toBe(true)
    expect(h.engine.getSpectatorState('tv').isPlaybackController).toBe(false)
    expect(h.pub().spectators).toEqual([])
    expect(h.pub().playbackSetup.controller).toMatchObject({ id: 'host' })
    expect(h.effectsOf('PARTICIPANT_REMOVED').at(-1)).toEqual({
      type: 'PARTICIPANT_REMOVED',
      playerId: 'tv',
      reason: 'left',
      participantKind: 'spectator',
    })
    // Unknown spectators: no-op; player ids are not spectators.
    const v = h.engine.version()
    h.ok({ type: 'SPECTATOR_LEAVE', spectatorId: 'tv' })
    expect(h.engine.version()).toBe(v)
    expect(h.err({ type: 'SPECTATOR_LEAVE', spectatorId: 'p1' })).toBe('INVALID_PAYLOAD')
  })

  it('the demo controller leaving mid-clip re-prepares on the host (§7)', () => {
    const h = new Harness()
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: true })
    h.ok({ type: 'SET_PLAYBACK_CONTROLLER', by: 'host', participantId: 'tv' })
    h.start()
    h.toListening()
    h.advance(2_000)
    h.ok({ type: 'SPECTATOR_LEAVE', spectatorId: 'tv' })
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.lastPlayback('prepare').target).toEqual({ kind: 'participant', id: 'host' })
    h.report('ready')
    expect(h.lastPlayback('resume').request).toMatchObject({ fromClipMs: 2_000 })
  })

  it('KICK_SPECTATOR is host-only and removes the device', () => {
    const h = new Harness()
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: true })
    expect(h.err({ type: 'KICK_SPECTATOR', by: 'p1', spectatorId: 'tv' })).toBe('NOT_HOST')
    expect(h.err({ type: 'KICK_SPECTATOR', by: 'host', spectatorId: 'nobody' })).toBe('PLAYER_NOT_FOUND')
    expect(h.err({ type: 'KICK_SPECTATOR', by: 'host', spectatorId: 'p1' })).toBe('PLAYER_NOT_FOUND')
    h.ok({ type: 'KICK_SPECTATOR', by: 'host', spectatorId: 'tv' })
    expect(h.pub().spectators).toEqual([])
    expect(h.effectsOf('PARTICIPANT_REMOVED').at(-1)).toEqual({
      type: 'PARTICIPANT_REMOVED',
      playerId: 'tv',
      reason: 'kicked',
      participantKind: 'spectator',
    })
  })

  it('disconnected spectator records do not accumulate', () => {
    const h = new Harness()
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: true })
    h.ok({ type: 'SET_PLAYBACK_CONTROLLER', by: 'host', participantId: 'tv' })
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: false })
    for (let i = 0; i < 30; i++) {
      h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: `s${i}`, connected: true })
      h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: `s${i}`, connected: false })
    }
    const spectators = h.pub().spectators!
    expect(spectators.length).toBeLessThanOrEqual(5)
    // The designated controller is never pruned; the most recent ones are kept.
    expect(spectators.map((s) => s.id)).toContain('tv')
    expect(spectators.map((s) => s.id)).toContain('s29')
  })

  it('player removals carry participantKind player', () => {
    const h = new Harness()
    h.ok({ type: 'PLAYER_LEAVE', playerId: 'p2' })
    expect(h.effectsOf('PARTICIPANT_REMOVED').at(-1)).toEqual({
      type: 'PARTICIPANT_REMOVED',
      playerId: 'p2',
      reason: 'left',
      participantKind: 'player',
    })
  })
})

describe('finding 8: the previous DJ does not get two turns in a row', () => {
  it('when the chosen next DJ disconnects, the fallback skips the previous DJ', () => {
    const h = new Harness({ players: 4, settings: { rounds: 3, djRotation: 'winner_takes_dj' } })
    startWithDj(h, (dj) => dj === 'p3')
    const track = h.toListening()
    h.answerFully('p2', correctAnswer(track))
    h.advance(TIMINGS.answerResultMs)
    expect(h.round().reveal!.nextDjId).toBe('p2')
    h.setConnected('p2', false)
    h.finishRound()
    expect(h.round().number).toBe(2)
    expect(h.dj()).not.toBe('p3')
    expect(h.dj()).toBe('host')
  })

  it('the previous DJ is chosen again only when nobody else is connected', () => {
    const h = new Harness({ players: 2, settings: { rounds: 3 } })
    startWithDj(h, (dj) => dj === 'p1')
    h.toListening()
    h.next()
    expect(h.round().reveal!.nextDjId).toBe('host')
    h.setConnected('host', false)
    h.finishRound()
    expect(h.dj()).toBe('p1')
  })
})

describe('finding 9: BUZZ results carry the arbitration outcome', () => {
  it('accepted buzzes and their duplicates report accepted + winner; stale won windows report the winner', () => {
    const h = new Harness({ players: 4 })
    h.start()
    const track = h.toListening()
    const [a, b, c] = h.nonDj()
    const w1 = h.round().buzzer.windowId!
    const accepted = h.cmd({ type: 'BUZZ', playerId: a!, windowId: w1, buzzId: 'win-1' })
    expect(accepted).toMatchObject({ ok: true, outcome: { buzz: { accepted: true, winnerId: a } } })
    expect(h.cmd({ type: 'BUZZ', playerId: a!, windowId: w1, buzzId: 'win-1' })).toEqual({
      ok: true,
      effects: [],
      outcome: { buzz: { accepted: true, winnerId: a } },
    })
    h.advance(TIMINGS.buzzLockedMs)
    h.submit(a!, { title: track.title })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    // A late press for the first window learns who won it.
    expect(h.cmd({ type: 'BUZZ', playerId: b!, windowId: w1, buzzId: 'late' })).toEqual({
      ok: false,
      error: { code: 'BUZZER_LOCKED', message: `winner:${a}` },
    })
    // The winner's retry is still recognised in the steal window.
    expect(h.cmd({ type: 'BUZZ', playerId: a!, windowId: w1, buzzId: 'win-1' })).toMatchObject({
      ok: true,
      outcome: { buzz: { accepted: true, winnerId: a } },
    })
    expect(h.cmd({ type: 'BUZZ', playerId: c!, windowId: 'never-existed', buzzId: 'x' })).toEqual({
      ok: false,
      error: { code: 'BUZZER_CLOSED', message: 'STALE_WINDOW' },
    })
  })
})

describe('finding 10/11: answer submission codes and the deadline boundary', () => {
  it('a re-submitted answer is ALREADY_SUBMITTED', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a] = h.nonDj()
    const attemptId = h.buzzAndAnswerPhase(a!)
    h.ok({ type: 'SUBMIT_ANSWER', playerId: a!, attemptId, answer: { title: 'x' } })
    expect(h.err({ type: 'SUBMIT_ANSWER', playerId: a!, attemptId, answer: { title: 'y' } })).toBe('ALREADY_SUBMITTED')
  })

  it('SUBMIT_ANSWER exactly at the deadline is accepted; 1 ms later it is STALE', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a] = h.nonDj()
    const attemptId = h.buzzAndAnswerPhase(a!)
    h.now = h.pub().deadline!
    h.ok({ type: 'SUBMIT_ANSWER', playerId: a!, attemptId, answer: { title: 'on time' } })

    const g = new Harness()
    g.start()
    g.toListening()
    const [x] = g.nonDj()
    const late = g.buzzAndAnswerPhase(x!)
    g.now = g.pub().deadline! + 1
    expect(g.err({ type: 'SUBMIT_ANSWER', playerId: x!, attemptId: late, answer: { title: 'late' } })).toBe('STALE')
  })
})

describe('finding 12: internal failures do not leak details', () => {
  it('returns INTERNAL without a message and leaves the state untouched', () => {
    let explode = false
    let n = 0
    const settings = applySettingsPatch({ ...DEFAULT_ROOM_SETTINGS, playbackMode: 'demo' }, {})!
    const engine = createRoomEngine({
      roomId: 'r',
      code: 'ABCDE',
      hostPlayer: { id: 'host', name: 'H', avatar: { emoji: 'x', hue: 1 } },
      settings,
      rng: createSeededRng(1),
      newId: () => {
        if (explode) throw new Error('secret internal detail')
        return `id-${++n}`
      },
      now: 0,
      timing: { ...TIMING },
    })
    const run = (cmd: EngineCommand) => engine.handle(cmd, 0)
    run({ type: 'PLAYER_JOIN', player: { id: 'p1', name: 'P', avatar: { emoji: 'y', hue: 2 } } })
    expect(run({ type: 'START_GAME', by: 'host' }).ok).toBe(true)
    const dj = engine.currentDjId()!
    const track = makeTrack(1)
    run({ type: 'SET_SUGGESTIONS', roundNumber: 1, tracks: [track], status: 'ready' })
    engine.tick(TIMING.djAnnounceMs)
    const before = JSON.stringify(engine.snapshot())
    explode = true
    const result = engine.handle({ type: 'SELECT_TRACK', by: dj, roundNumber: 1, track }, TIMING.djAnnounceMs)
    expect(result).toEqual({ ok: false, error: { code: 'INTERNAL' } })
    expect(JSON.stringify(engine.snapshot())).toBe(before)
  })
})
