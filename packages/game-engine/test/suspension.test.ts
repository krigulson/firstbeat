import { describe, expect, it } from 'vitest'
import { restoreRoomEngine, SNAPSHOT_SCHEMA_VERSION } from '../src'
import { Harness, TIMINGS, correctAnswer } from './harness'

describe('PAUSE / RESUME', () => {
  it('freezes the answering timer and restores the remaining time', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a] = h.nonDj()
    h.buzzAndAnswerPhase(a!)
    h.advance(4_000)
    const remaining = h.pub().deadline! - h.now
    h.ok({ type: 'PAUSE', by: 'host' })
    expect(h.pub()).toMatchObject({ phase: 'PAUSED', suspendedPhase: 'ANSWERING', deadline: null })
    expect(h.engine.nextDeadline()).toBeNull()
    expect(h.err({ type: 'SUBMIT_ANSWER', playerId: a!, attemptId: h.priv(a!).answer!.attemptId, answer: {} })).toBe(
      'INVALID_PHASE',
    )
    expect(h.err({ type: 'PAUSE', by: 'host' })).toBe('INVALID_PHASE')
    h.advance(60_000)
    expect(h.phase()).toBe('PAUSED')
    expect(h.priv(a!).answer!.deadline).toBe(h.now + remaining)
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.pub()).toMatchObject({ phase: 'ANSWERING', suspendedPhase: null, deadline: h.now + remaining })
    expect(h.priv(a!).answer!.deadline).toBe(h.now + remaining)
    expect(h.submit(a!, { title: 'x' }).ok).toBe(true)
  })

  it('pausing LISTENING pauses audio; resume re-enters via COUNTDOWN and keeps window and clip position', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    h.advance(3_000)
    const closesAt = h.round().buzzer.closesAt!
    h.ok({ type: 'PAUSE', by: 'host' })
    expect(h.lastPlayback().request.action).toBe('pause')
    expect(h.round().buzzer.open).toBe(false)
    expect(h.buzz(h.nonDj()[0]!)).toMatchObject({ ok: false, error: { code: 'BUZZER_CLOSED' } })
    h.advance(30_000)
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.phase()).toBe('COUNTDOWN')
    const resume = h.lastPlayback('resume')
    expect(resume.request).toMatchObject({ fromClipMs: 3_000, atServerTime: h.now + TIMINGS.countdownMs })
    h.advance(TIMINGS.countdownMs)
    expect(h.phase()).toBe('LISTENING')
    const remainingBefore = closesAt - (h.now - 30_000 - TIMINGS.countdownMs)
    expect(h.round().buzzer.closesAt! - h.now).toBe(remainingBefore)
    expect(h.round().playback).toMatchObject({ status: 'playing', positionMs: 3_000, updatedAt: h.now })
    // Reaction time excludes the paused time.
    h.advance(1_000)
    const [a] = h.nonDj()
    expect(h.buzz(a!).ok).toBe(true)
    expect(h.round().activeBuzz!.reactionMs).toBe(4_000)
  })

  it('pausing in timer phases restores each timer exactly', () => {
    const h = new Harness()
    h.start()
    h.advance(1_000) // DJ_SELECTION (3 s) with 2 s left
    h.ok({ type: 'PAUSE', by: 'host' })
    h.advance(10_000)
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.pub()).toMatchObject({ phase: 'DJ_SELECTION', deadline: h.now + 2_000 })
    h.suggest()
    h.advance(2_000)
    expect(h.phase()).toBe('TRACK_SELECTION')
    h.ok({ type: 'PAUSE', by: 'host' })
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.pub().deadline).toBe(h.now + h.settings.trackSelectionTimeSec * 1000)
  })

  it('pausing in PREPARING_PLAYBACK continues to COUNTDOWN on resume if the clip became ready meanwhile', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    h.ok({ type: 'PAUSE', by: 'host' })
    expect(h.report('ready').ok).toBe(true)
    expect(h.phase()).toBe('PAUSED')
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.phase()).toBe('COUNTDOWN')
  })

  it('END_GAME from PAUSED shows results over the rounds played so far', () => {
    const h = new Harness({ settings: { rounds: 5 } })
    h.start()
    const track = h.toListening()
    const [a] = h.nonDj()
    h.answerFully(a!, correctAnswer(track))
    h.ok({ type: 'PAUSE', by: 'host' })
    h.ok({ type: 'END_GAME', by: 'host' })
    expect(h.phase()).toBe('GAME_COMPLETE')
    const results = h.pub().results!
    expect(results.roundsPlayed).toBe(1)
    expect(results.ranking[0]).toMatchObject({ playerId: a, score: 20, rank: 1 })
    expect(h.events('game_finished').at(-1)).toEqual({ type: 'game_finished', gameNumber: 1, winnerId: a })
  })

  it('SKIP_ROUND reveals with a track, or moves to the next round without one', () => {
    const h = new Harness({ settings: { rounds: 3 } })
    h.start()
    expect(h.err({ type: 'SKIP_ROUND', by: 'p1' })).toBe('NOT_HOST')
    h.ok({ type: 'SKIP_ROUND', by: 'host' })
    expect(h.phase()).toBe('DJ_SELECTION')
    expect(h.round().number).toBe(2)
    h.toListening()
    const [a] = h.nonDj()
    h.buzzAndAnswerPhase(a!)
    h.ok({ type: 'SKIP_ROUND', by: 'host' })
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal).toMatchObject({ endReason: 'skipped', attempts: [] })
    expect(h.err({ type: 'SKIP_ROUND', by: 'host' })).toBe('INVALID_PHASE')
  })

  it('SKIP_ROUND during a playback fault reports playback_failed', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    h.select(h.engine.currentSuggestions()[0]!)
    h.report('error')
    expect(h.phase()).toBe('RECOVERING')
    h.ok({ type: 'SKIP_ROUND', by: 'host' })
    expect(h.round().reveal!.endReason).toBe('playback_failed')
  })

  it('RETURN_TO_LOBBY keeps players and resets scores', () => {
    const h = new Harness({ settings: { rounds: 1 } })
    h.start()
    const track = h.toListening()
    h.answerFully(h.nonDj()[0]!, correctAnswer(track))
    h.advance(TIMINGS.answerResultMs)
    h.finishRound()
    expect(h.phase()).toBe('GAME_COMPLETE')
    expect(h.err({ type: 'RETURN_TO_LOBBY', by: 'p1' })).toBe('NOT_HOST')
    h.ok({ type: 'UPDATE_SETTINGS', by: 'host', patch: { rounds: 2 } })
    h.ok({ type: 'RETURN_TO_LOBBY', by: 'host' })
    expect(h.pub()).toMatchObject({ phase: 'LOBBY', results: null, round: null, totalRounds: 2 })
    expect(h.pub().players).toHaveLength(4)
    expect(h.pub().players.every((p) => p.score === 0)).toBe(true)
    h.start()
    expect(h.pub().gameNumber).toBe(2)
  })
})

describe('snapshot / restore and server restart', () => {
  it('round-trips through JSON; a restored engine waits for RECOVER_AFTER_RESTART', () => {
    const a = new Harness({ seed: 9 })
    a.start()
    const track = a.toListening()
    a.advance(2_500)
    const snap = a.engine.snapshot()
    expect(snap.schemaVersion).toBe(SNAPSHOT_SCHEMA_VERSION)
    const json = JSON.stringify(snap)
    let counter = Number(a.newId().slice(3))
    const restored = restoreRoomEngine(JSON.parse(json) as typeof snap, {
      rng: () => 0.5,
      newId: () => `id-${++counter}`,
      now: a.now,
    })
    expect(restored.getPublicState(a.now)).toEqual(a.engine.getPublicState(a.now))
    expect(restored.version()).toBe(a.engine.version())
    expect(restored.currentTrack()).toEqual(track)
    expect(JSON.stringify(restored.snapshot())).toBe(json)
    // Until RECOVER_AFTER_RESTART: no deadlines, tick() is a no-op and other commands are refused.
    expect(restored.nextDeadline()).toBeNull()
    expect(restored.tick(a.now + 3_600_000)).toEqual([])
    const winner = a.nonDj()[0]!
    const windowId = a.round().buzzer.windowId!
    expect(restored.handle({ type: 'BUZZ', playerId: winner, windowId, buzzId: 'same' }, a.now)).toEqual({
      ok: false,
      error: { code: 'INVALID_PHASE', message: 'RECOVERY_PENDING' },
    })
    expect(JSON.stringify(restored.snapshot())).toBe(json)
    expect(restored.handle({ type: 'RECOVER_AFTER_RESTART' }, a.now).ok).toBe(true)
    expect(restored.getPublicState(a.now)).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'server_restart' })
  })

  it('rejects unknown schema versions and malformed data', () => {
    const deps = { rng: () => 0, newId: () => 'x', now: 0 }
    expect(() => restoreRoomEngine({ schemaVersion: 999, data: {} }, deps)).toThrow(/schemaVersion/)
    expect(() => restoreRoomEngine({ schemaVersion: SNAPSHOT_SCHEMA_VERSION, data: { phase: 'LOBBY' } }, deps)).toThrow(
      /INVALID_SNAPSHOT/,
    )
  })

  it('RECOVER_AFTER_RESTART restarts an interrupted round from TRACK_SELECTION (same DJ, points kept)', () => {
    const h = new Harness()
    h.start()
    const track = h.toListening()
    const dj = h.dj()
    const [a] = h.nonDj()
    h.answerFully(a!, { title: track.title })
    expect(h.pub().players.find((p) => p.id === a)!.score).toBe(10)
    h.restore()
    h.now += 60_000
    h.ok({ type: 'RECOVER_AFTER_RESTART' })
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'server_restart', suspendedPhase: 'TRACK_SELECTION' })
    expect(h.pub().players.every((p) => !p.connected)).toBe(true)
    expect(h.round()).toMatchObject({ number: 1, djId: dj, trackSelected: false, attempts: [] })
    expect(h.round().criteria.every((c) => c.status === 'open')).toBe(true)
    expect(h.pub().players.find((p) => p.id === a)!.score).toBe(10)
    expect(h.engine.playedTrackIds()).toContain(track.id)
    expect(h.effectsOf('REQUEST_SUGGESTIONS').at(-1)).toMatchObject({ roundNumber: 1, djId: dj, excludeTrackIds: [track.id] })
    expect(h.engine.nextDeadline()).toBeNull()
    for (const id of h.playerIds) h.setConnected(id, true)
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.pub()).toMatchObject({ phase: 'TRACK_SELECTION', deadline: h.now + h.settings.trackSelectionTimeSec * 1000 })
    h.suggest()
    expect(h.err({ type: 'SELECT_TRACK', by: dj, roundNumber: 1, track })).toBe('TRACK_ALREADY_PLAYED')
    h.select(h.engine.currentSuggestions()[0]!)
    h.playClip()
    expect(h.phase()).toBe('LISTENING')
  })

  it('RECOVER_AFTER_RESTART in a revealed round continues with that phase; in the lobby it only marks disconnects', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    h.next()
    expect(h.phase()).toBe('TRACK_REVEAL')
    h.restore()
    h.ok({ type: 'RECOVER_AFTER_RESTART' })
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', suspendedPhase: 'TRACK_REVEAL' })
    h.setConnected('host', true)
    h.ok({ type: 'RESUME', by: 'host' })
    expect(h.pub()).toMatchObject({ phase: 'TRACK_REVEAL', deadline: h.now + TIMINGS.trackRevealMs })

    const lobby = new Harness()
    lobby.restore()
    lobby.ok({ type: 'RECOVER_AFTER_RESTART' })
    expect(lobby.pub().phase).toBe('LOBBY')
    expect(lobby.pub().players.every((p) => !p.connected)).toBe(true)
  })
})
