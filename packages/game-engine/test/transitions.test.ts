import { describe, expect, it } from 'vitest'
import { GAME_PHASES, type GamePhase } from '@firstbeat/shared'
import { COMMAND_PHASES, PHASE_TRANSITIONS, ROUND_PHASES, canTransition, type EngineCommand } from '../src'
import { Harness, TIMINGS, makeTrack } from './harness'

describe('transition table', () => {
  it('covers every phase and only references known phases', () => {
    expect(Object.keys(PHASE_TRANSITIONS).sort()).toEqual([...GAME_PHASES].sort())
    for (const targets of Object.values(PHASE_TRANSITIONS)) {
      for (const t of targets) expect(GAME_PHASES).toContain(t)
    }
  })

  it('encodes the documented transitions', () => {
    const allowed: Array<[GamePhase, GamePhase]> = [
      ['LOBBY', 'DJ_SELECTION'],
      ['DJ_SELECTION', 'TRACK_SELECTION'],
      ['TRACK_SELECTION', 'PREPARING_PLAYBACK'],
      ['PREPARING_PLAYBACK', 'COUNTDOWN'],
      ['COUNTDOWN', 'LISTENING'],
      ['LISTENING', 'BUZZ_LOCKED'],
      ['LISTENING', 'TRACK_REVEAL'],
      ['BUZZ_LOCKED', 'ANSWERING'],
      ['ANSWERING', 'ANSWER_VALIDATION'],
      ['ANSWER_VALIDATION', 'STEAL'],
      ['ANSWER_VALIDATION', 'TRACK_REVEAL'],
      ['STEAL', 'BUZZ_LOCKED'],
      ['STEAL', 'TRACK_REVEAL'],
      ['TRACK_REVEAL', 'ROUND_COMPLETE'],
      ['ROUND_COMPLETE', 'DJ_SELECTION'],
      ['ROUND_COMPLETE', 'GAME_COMPLETE'],
      ['GAME_COMPLETE', 'DJ_SELECTION'],
      ['GAME_COMPLETE', 'LOBBY'],
      ['PAUSED', 'ANSWERING'],
      ['RECOVERING', 'PREPARING_PLAYBACK'],
    ]
    for (const [from, to] of allowed) expect(canTransition(from, to), `${from}→${to}`).toBe(true)
    for (const phase of ROUND_PHASES) {
      expect(canTransition(phase, 'PAUSED')).toBe(true)
      expect(canTransition(phase, 'GAME_COMPLETE')).toBe(true)
      expect(canTransition(phase, 'ABORTED')).toBe(true)
      expect(canTransition('PAUSED', phase)).toBe(true)
    }
  })

  it('rejects undocumented transitions', () => {
    const forbidden: Array<[GamePhase, GamePhase]> = [
      ['LOBBY', 'LISTENING'],
      ['LOBBY', 'PAUSED'],
      ['DJ_SELECTION', 'LISTENING'],
      ['TRACK_SELECTION', 'LISTENING'],
      ['PREPARING_PLAYBACK', 'LISTENING'],
      ['LISTENING', 'ANSWERING'],
      ['BUZZ_LOCKED', 'STEAL'],
      ['ANSWERING', 'STEAL'],
      ['STEAL', 'ANSWERING'],
      ['TRACK_REVEAL', 'DJ_SELECTION'],
      ['GAME_COMPLETE', 'PAUSED'],
      ['GAME_COMPLETE', 'LISTENING'],
      ['RECOVERING', 'PAUSED'],
      ['RECOVERING', 'LOBBY'],
      ['ABORTED', 'LOBBY'],
    ]
    for (const [from, to] of forbidden) expect(canTransition(from, to), `${from}→${to}`).toBe(false)
    expect(PHASE_TRANSITIONS.ABORTED).toEqual([])
  })

  it('records every observed phase change of a full game as a legal transition', () => {
    const h = new Harness({ players: 3, settings: { rounds: 2 } })
    const seen: Array<[GamePhase, GamePhase]> = []
    let last = h.phase() as GamePhase
    h.observers.push((x) => {
      const now = x.phase() as GamePhase
      if (now !== last) seen.push([last, now])
      last = now
    })
    h.start()
    for (let r = 0; r < 2; r++) {
      const track = h.toListening()
      const [a] = h.nonDj()
      h.answerFully(a!, { title: 'nope nope nope', artist: track.artists[0]!, year: '1800' })
      h.advance(TIMINGS.answerResultMs)
      expect(h.phase()).toBe('STEAL')
      h.next() // steal window expires
      h.finishRound()
    }
    expect(h.phase()).toBe('GAME_COMPLETE')
    for (const [from, to] of seen) expect(canTransition(from, to), `${from}→${to}`).toBe(true)
    expect(seen.length).toBeGreaterThan(15)
  })
})

describe('command phase table → INVALID_PHASE', () => {
  it('lists every command type', () => {
    const types: EngineCommand['type'][] = [
      'PLAYER_JOIN',
      'PLAYER_LEAVE',
      'PLAYER_CONNECTION',
      'PLAYER_UPDATE_PROFILE',
      'PLAYER_LATENCY',
      'SPECTATOR_CONNECTION',
      'SPECTATOR_LEAVE',
      'KICK_SPECTATOR',
      'KICK',
      'TRANSFER_HOST',
      'UPDATE_SETTINGS',
      'UPDATE_LIVE_SETTINGS',
      'VOTE_ANSWER',
      'SET_TRACK_FACT',
      'SET_ANSWER_OPTIONS',
      'DISPUTE_ANSWER',
      'SET_PLAYBACK_CONTROLLER',
      'PROVIDER_STATUS',
      'START_GAME',
      'PAUSE',
      'RESUME',
      'SKIP_ROUND',
      'END_GAME',
      'PLAY_AGAIN',
      'RETURN_TO_LOBBY',
      'SET_SUGGESTIONS',
      'SELECT_TRACK',
      'BUZZ',
      'SUBMIT_ANSWER',
      'REVIEW_DECISION',
      'PLAYBACK_REPORT',
      'RECOVER_AFTER_RESTART',
    ]
    expect(Object.keys(COMMAND_PHASES).sort()).toEqual([...types].sort())
  })

  it('rejects host commands in the wrong phase without changing anything', () => {
    const h = new Harness()
    const v = h.engine.version()
    expect(h.err({ type: 'PAUSE', by: 'host' })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'RESUME', by: 'host' })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'SKIP_ROUND', by: 'host' })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'END_GAME', by: 'host' })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'PLAY_AGAIN', by: 'host' })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'RETURN_TO_LOBBY', by: 'host' })).toBe('INVALID_PHASE')
    expect(h.engine.version()).toBe(v)

    h.start()
    expect(h.err({ type: 'START_GAME', by: 'host' })).toBe('GAME_IN_PROGRESS')
    expect(h.err({ type: 'UPDATE_SETTINGS', by: 'host', patch: { rounds: 5 } })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'PLAY_AGAIN', by: 'host' })).toBe('INVALID_PHASE')
  })

  it('rejects round commands outside their phase', () => {
    const h = new Harness()
    h.start()
    const tracks = h.suggest()
    // SELECT_TRACK during the DJ announcement.
    expect(
      h.err({ type: 'SELECT_TRACK', by: h.dj(), roundNumber: 1, track: tracks[0]! }),
    ).toBe('INVALID_PHASE')
    h.advance(TIMINGS.djAnnounceMs)
    h.select(tracks[0]!)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    // A second selection is now out of phase.
    expect(h.err({ type: 'SELECT_TRACK', by: h.dj(), roundNumber: 1, track: tracks[1]! })).toBe('INVALID_PHASE')
    // Suggestions after the track is locked are out of phase.
    expect(h.err({ type: 'SET_SUGGESTIONS', roundNumber: 1, tracks: [makeTrack(99)], status: 'ready' })).toBe(
      'INVALID_PHASE',
    )
    // No answer phase yet.
    const someone = h.nonDj()[0]!
    expect(h.err({ type: 'SUBMIT_ANSWER', playerId: someone, attemptId: 'x', answer: {} })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'REVIEW_DECISION', by: h.dj(), reviewId: 'r', accept: true })).toBe('INVALID_PHASE')
    // Buzzing before LISTENING: there is no open window.
    expect(h.buzz(someone)).toMatchObject({ ok: false, error: { code: 'BUZZER_CLOSED' } })
  })

  it('rejects everything with ROOM_CLOSED once ABORTED', () => {
    const h = new Harness({ players: 2 })
    h.ok({ type: 'PLAYER_LEAVE', playerId: 'p1' })
    h.ok({ type: 'PLAYER_LEAVE', playerId: 'host' })
    expect(h.phase()).toBe('ABORTED')
    expect(h.effectsOf('ROOM_EMPTY')).toHaveLength(1)
    expect(h.events('game_aborted')).toHaveLength(1)
    expect(h.err({ type: 'PLAYER_JOIN', player: { id: 'z', name: 'Z', avatar: { emoji: 'x', hue: 1 } } })).toBe(
      'ROOM_CLOSED',
    )
    expect(h.engine.nextDeadline()).toBeNull()
  })
})
