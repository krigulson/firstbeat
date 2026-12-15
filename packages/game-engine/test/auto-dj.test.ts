import { describe, expect, it } from 'vitest'
import { AUTO_DJ_ID, applySettingsPatch, DEFAULT_ROOM_SETTINGS } from '@firstbeat/shared'
import { Harness, TIMINGS, correctAnswer } from './harness'

/** Answers the latest REQUEST_AUTO_TRACK like the server does. */
function serveAutoTrack(h: Harness) {
  const req = h.effectsOf('REQUEST_AUTO_TRACK').at(-1)
  if (!req) throw new Error('no REQUEST_AUTO_TRACK')
  const [track] = h.freshTracks(1)
  h.ok({ type: 'SELECT_TRACK', by: req.djId, roundNumber: req.roundNumber, track: track!, requestId: req.requestId })
  return { req, track: track! }
}

describe('Auto DJ', () => {
  it('lets every player guess: the game picks each song, nobody is DJ', () => {
    const h = new Harness({ players: 3, settings: { djMode: 'auto', rounds: 2 } })
    h.ok({ type: 'START_GAME', by: 'host' })
    // No DJ announcement: straight to the automatic song request.
    expect(h.phase()).toBe('TRACK_SELECTION')
    expect(h.round().djId).toBe(AUTO_DJ_ID)
    expect(h.effectsOf('REQUEST_SUGGESTIONS')).toHaveLength(0)
    expect(h.events('dj_assigned')).toHaveLength(0)
    for (const id of h.playerIds) expect(h.priv(id).isDj).toBe(false)

    const { req, track } = serveAutoTrack(h)
    expect(req.djId).toBe(AUTO_DJ_ID)
    h.playClip()
    // Everyone — the host included — may buzz.
    expect(h.round().buzzer.eligiblePlayerIds.sort()).toEqual([...h.playerIds].sort())
    for (const id of h.playerIds) expect(h.priv(id).canBuzz).toBe(true)
    h.answerFully('host', correctAnswer(track))
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal?.nextDjId).toBeNull()
    expect(h.pub().players.find((p) => p.id === 'host')?.score).toBe(20)

    h.next()
    h.next()
    // Round 2 again without a DJ.
    expect(h.phase()).toBe('TRACK_SELECTION')
    expect(h.round().number).toBe(2)
    expect(h.round().djId).toBe(AUTO_DJ_ID)
    serveAutoTrack(h)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
  })

  it('rejects song picks from players and skips the round when the server finds no song', () => {
    const h = new Harness({ players: 3, settings: { djMode: 'auto', rounds: 2 } })
    h.ok({ type: 'START_GAME', by: 'host' })
    const [track] = h.freshTracks(1)
    expect(h.err({ type: 'SELECT_TRACK', by: 'host', roundNumber: 1, track: track! })).toBe('NOT_DJ')
    const req = h.effectsOf('REQUEST_AUTO_TRACK').at(-1)!
    h.ok({ type: 'SKIP_ROUND', by: 'system', requestId: req.requestId })
    expect(h.round().number).toBe(2)
    expect(h.phase()).toBe('TRACK_SELECTION')
  })

  it('decides close answers automatically (there is no DJ to review them)', () => {
    const h = new Harness({ players: 3, settings: { djMode: 'auto', validationMode: 'dj_review' } })
    h.ok({ type: 'START_GAME', by: 'host' })
    const { track } = serveAutoTrack(h)
    h.playClip()
    h.answerFully('p1', { title: track.title.slice(0, -2), artist: track.artists[0] })
    // No 20 s wait for a DJ review: the result shows for the normal time and the round moves on.
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).not.toBe('ANSWER_VALIDATION')
  })

  it('needs playback no player operates: never together with manual mode', () => {
    expect(applySettingsPatch({ ...DEFAULT_ROOM_SETTINGS, playbackMode: 'manual' }, { djMode: 'auto' })).toBeNull()
    expect(applySettingsPatch({ ...DEFAULT_ROOM_SETTINGS, playbackMode: 'demo' }, { djMode: 'auto' })?.djMode).toBe('auto')
    expect(applySettingsPatch({ ...DEFAULT_ROOM_SETTINGS, playbackMode: 'spotify' }, { djMode: 'auto' })?.djMode).toBe('auto')
  })
})
