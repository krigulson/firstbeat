import { describe, expect, it } from 'vitest'
import { Harness, TIMINGS, correctAnswer } from './harness'

describe('full happy-path game', () => {
  it('plays a 3-round game from lobby to results with steals, reveals and rotation', () => {
    const h = new Harness({ players: 4, settings: { rounds: 3 } })
    expect(h.phase()).toBe('LOBBY')
    expect(h.pub().canStart).toEqual({ ok: true, blockers: [] })
    h.start()
    expect(h.pub().gameNumber).toBe(1)
    expect(h.events('game_started')).toEqual([{ type: 'game_started', gameNumber: 1 }])

    const djs: string[] = []
    for (let round = 1; round <= 3; round++) {
      expect(h.round().number).toBe(round)
      const dj = h.dj()
      djs.push(dj)
      const track = h.toListening()
      const [first, second] = h.nonDj()
      // First buzz: title right, artist wrong → steal for the artist (year left blank).
      h.answerFully(first!, { title: track.title, artist: 'Definitely Wrong Person' })
      const afterFirst = h.round()
      expect(afterFirst.attempts[0]!.verdicts).toEqual({ title: 'correct', artist: 'incorrect', year: 'not_attempted' })
      expect(afterFirst.criteria.find((c) => c.id === 'title')).toMatchObject({ status: 'awarded', awardedTo: first })
      h.advance(TIMINGS.answerResultMs)
      expect(h.phase()).toBe('STEAL')
      expect(h.round().buzzer.eligiblePlayerIds).not.toContain(first)
      expect(h.round().buzzer.eligiblePlayerIds).toContain(second)
      // Steal: artist + year right; title is already awarded and offered no more.
      h.buzzAndAnswerPhase(second!)
      expect(h.priv(second!).answer?.criteria).toEqual(['artist', 'year'])
      expect(h.submit(second!, correctAnswer(track)).ok).toBe(true)
      expect(h.round().criteria.every((c) => c.status === 'awarded')).toBe(true)
      h.advance(TIMINGS.answerResultMs)
      expect(h.phase()).toBe('TRACK_REVEAL')
      const reveal = h.round().reveal!
      expect(reveal.endReason).toBe('all_resolved')
      expect(reveal.track.title).toBe(track.title)
      expect(reveal.attempts.map((a) => a.playerId)).toEqual([first, second])
      expect(reveal.roundPoints).toEqual({ [first!]: 10, [second!]: 10 })
      expect(h.engine.playedTrackIds()).toContain(track.id)
      h.next()
      expect(h.phase()).toBe('ROUND_COMPLETE')
      h.next()
    }
    expect(h.phase()).toBe('GAME_COMPLETE')
    const results = h.pub().results!
    expect(results.roundsPlayed).toBe(3)
    expect(results.gameNumber).toBe(1)
    const finished = h.effectsOf('GAME_FINISHED')
    expect(finished).toHaveLength(1)
    expect(h.events('game_finished')).toHaveLength(1)
    const total = h.pub().players.reduce((sum, p) => sum + p.score, 0)
    expect(total).toBe(3 * 20)
    expect(h.pub().round).toBeNull()
    expect(h.engine.nextDeadline()).toBeNull()

    // Play again keeps players and settings, resets scores, new game number.
    h.ok({ type: 'PLAY_AGAIN', by: 'host' })
    expect(h.phase()).toBe('DJ_SELECTION')
    expect(h.pub().gameNumber).toBe(2)
    expect(h.pub().players.every((p) => p.score === 0)).toBe(true)
    expect(h.engine.playedTrackIds()).toEqual([])
    expect(new Set(djs).size).toBeGreaterThan(1)
  })
})
