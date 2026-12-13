import { describe, expect, it } from 'vitest'
import { Harness, TIMINGS, makeTrack } from './harness'

describe('deadlines and tick()', () => {
  it('nextDeadline() is the earliest of phase, host-grace and DJ-grace deadlines', () => {
    const h = new Harness()
    h.start()
    h.toTrackSelection()
    const phaseDeadline = h.pub().deadline!
    expect(h.engine.nextDeadline()).toBe(phaseDeadline)
    const dj = h.dj()
    if (dj !== 'host') h.setConnected('host', false)
    h.setConnected(dj, false)
    // DJ grace (10 s) < host grace (30 s) and < selection timer (30 s).
    expect(h.engine.nextDeadline()).toBe(h.now + TIMINGS.djDisconnectGraceMs)
    expect(phaseDeadline).toBeGreaterThan(h.now + TIMINGS.djDisconnectGraceMs)
  })

  it('a late tick cascades through every due phase at its scheduled time', () => {
    const h = new Harness({ settings: { rounds: 3 } })
    h.start()
    h.toListening()
    h.next() // → TRACK_REVEAL
    const revealAt = h.now
    // One tick far in the future: reveal → round complete → DJ selection → track selection
    // → auto-select fails (no suggestions) → REQUEST_AUTO_TRACK → wait → skip → round 3 …
    h.now += 1_000_000
    h.tick()
    const roundsSkipped = h.effectsOf('REQUEST_AUTO_TRACK').length
    expect(roundsSkipped).toBe(2)
    expect(h.phase()).toBe('GAME_COMPLETE')
    const finishedAt = h.pub().results!.finishedAt
    const expected =
      revealAt +
      TIMINGS.trackRevealMs +
      TIMINGS.roundCompleteMs +
      2 * (TIMINGS.djAnnounceMs + h.settings.trackSelectionTimeSec * 1000 + TIMINGS.preparePlaybackTimeoutMs)
    expect(finishedAt).toBe(expected)
    expect(h.engine.nextDeadline()).toBeNull()
  })

  it('a cascade stops at phases that wait for input', () => {
    const h = new Harness()
    h.start()
    h.suggest([makeTrack(1)])
    h.now += 1_000_000
    h.tick()
    // DJ_SELECTION → TRACK_SELECTION → auto-select → PREPARING_PLAYBACK → timeout → RECOVERING.
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'playback_error' })
    expect(h.engine.nextDeadline()).toBeNull()
  })

  it('suggestions delivered while paused are used when an automatic-track wait expires', () => {
    const h = new Harness()
    h.start()
    h.advance(TIMINGS.djAnnounceMs)
    h.advance(h.settings.trackSelectionTimeSec * 1000)
    expect(h.effectsOf('REQUEST_AUTO_TRACK')).toHaveLength(1)
    h.ok({ type: 'PAUSE', by: 'host' })
    h.ok({ type: 'SET_SUGGESTIONS', roundNumber: 1, tracks: [makeTrack(4)], status: 'ready' })
    expect(h.phase()).toBe('PAUSED')
    h.ok({ type: 'RESUME', by: 'host' })
    h.next()
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.engine.currentTrack()!.id).toBe(makeTrack(4).id)
  })

  it('the buzzer window closes exactly at closesAt', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const closesAt = h.round().buzzer.closesAt!
    h.now = closesAt - 1
    h.tick()
    expect(h.phase()).toBe('LISTENING')
    expect(h.buzz(h.nonDj()[0]!, 'late-but-ok').ok).toBe(true)

    const g = new Harness()
    g.start()
    g.toListening()
    g.now = g.round().buzzer.closesAt!
    g.tick()
    expect(g.phase()).toBe('TRACK_REVEAL')
    expect(g.pub().phaseStartedAt).toBe(g.now)
  })
})
