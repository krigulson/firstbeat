import { describe, expect, it } from 'vitest'
import { Harness } from './harness'

describe('UPDATE_LIVE_SETTINGS (host changes timing mid-game)', () => {
  it('is rejected in the lobby and for non-hosts', () => {
    const h = new Harness()
    expect(h.err({ type: 'UPDATE_LIVE_SETTINGS', by: 'host', patch: { answerTimeSec: 30 } })).toBe('INVALID_PHASE')
    h.start()
    const guest = h.playerIds.find((id) => id !== 'host')!
    expect(h.err({ type: 'UPDATE_LIVE_SETTINGS', by: guest, patch: { answerTimeSec: 30 } })).toBe('NOT_HOST')
  })

  it('a new answer time is used by the next answer attempt; the running clip is untouched', () => {
    const h = new Harness({ settings: { answerTimeSec: 15, clipDurationSec: 10 } })
    h.start()
    h.toListening()
    const clipDeadline = h.pub().deadline
    h.ok({ type: 'UPDATE_LIVE_SETTINGS', by: 'host', patch: { answerTimeSec: 40, clipDurationSec: 20 } })
    expect(h.pub().deadline).toBe(clipDeadline)
    expect(h.settings).toMatchObject({ answerTimeSec: 40, clipDurationSec: 20 })
    const [guesser] = h.nonDj()
    h.buzzAndAnswerPhase(guesser!)
    expect(h.pub().deadline! - h.now).toBe(40_000)
  })

  it('the new clip length applies to the next round', () => {
    const h = new Harness({ settings: { rounds: 3, clipDurationSec: 10 } })
    h.start()
    h.toListening()
    h.ok({ type: 'UPDATE_LIVE_SETTINGS', by: 'host', patch: { clipDurationSec: 25 } })
    h.next() // clip ends unanswered → TRACK_REVEAL
    h.finishRound()
    h.toListening()
    expect(h.lastPlayback('prepare').request).toMatchObject({ clip: { durationMs: 25_000 } })
  })

  it('rounds can be raised or lowered, but not below the current round', () => {
    const h = new Harness({ settings: { rounds: 5 } })
    h.start()
    h.toListening()
    h.next()
    h.finishRound()
    h.toListening()
    expect(h.round().number).toBe(2)
    expect(h.err({ type: 'UPDATE_LIVE_SETTINGS', by: 'host', patch: { rounds: 1 } })).toBe('INVALID_SETTINGS')
    h.ok({ type: 'UPDATE_LIVE_SETTINGS', by: 'host', patch: { rounds: 2 } })
    expect(h.pub().totalRounds).toBe(2)
    h.next()
    h.finishRound()
    expect(h.phase()).toBe('GAME_COMPLETE')
  })
})
