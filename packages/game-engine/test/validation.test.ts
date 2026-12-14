import { describe, expect, it } from 'vitest'
import type { EngineCommand } from '../src'
import { Harness, correctAnswer, CLOSE_TITLE, keyOf } from './harness'
import { matchTitle } from '@firstbeat/answer-engine'

/** Snapshot without the buzzer ledger (which records rejected buzzes for idempotency). */
function observable(h: Harness): string {
  const data = JSON.parse(JSON.stringify(h.engine.snapshot().data)) as { round: { buzzer: unknown } | null }
  if (data.round) data.round.buzzer = null
  return JSON.stringify({ data, pub: h.pub() })
}

describe('validation order', () => {
  it('membership → permission → round → phase', () => {
    const h = new Harness()
    expect(h.err({ type: 'START_GAME', by: 'ghost' })).toBe('PLAYER_NOT_FOUND')
    expect(h.err({ type: 'START_GAME', by: 'p1' })).toBe('NOT_HOST')
    h.start()
    const tracks = h.suggest()
    const dj = h.dj()
    const other = h.nonDj().find((id) => id !== 'host')!
    expect(h.err({ type: 'SELECT_TRACK', by: 'ghost', roundNumber: 1, track: tracks[0]! })).toBe('PLAYER_NOT_FOUND')
    expect(h.err({ type: 'SELECT_TRACK', by: other, roundNumber: 1, track: tracks[0]! })).toBe('NOT_DJ')
    // Wrong round beats wrong phase (still DJ_SELECTION).
    expect(h.err({ type: 'SELECT_TRACK', by: dj, roundNumber: 7, track: tracks[0]! })).toBe('STALE')
    expect(h.err({ type: 'SELECT_TRACK', by: dj, roundNumber: 1, track: tracks[0]! })).toBe('INVALID_PHASE')
    expect(h.err({ type: 'SET_SUGGESTIONS', roundNumber: 2, tracks: [], status: 'empty' })).toBe('STALE')
    expect(h.err({ type: 'KICK', by: other, playerId: dj })).toBe('NOT_HOST')
    expect(h.err({ type: 'KICK', by: 'host', playerId: 'ghost' })).toBe('PLAYER_NOT_FOUND')
    expect(h.err({ type: 'KICK', by: 'host', playerId: 'host' })).toBe('INVALID_PAYLOAD')
  })

  it('a rejected command never changes state or bumps the version', () => {
    const h = new Harness()
    h.start()
    const track = h.toListening()
    const dj = h.dj()
    const [a, b] = h.nonDj().filter((id) => id !== 'host')
    const rejected: EngineCommand[] = [
      { type: 'START_GAME', by: 'host' },
      { type: 'UPDATE_SETTINGS', by: 'host', patch: { rounds: 9 } },
      { type: 'SELECT_TRACK', by: dj, roundNumber: 1, track },
      { type: 'SUBMIT_ANSWER', playerId: a!, attemptId: 'nope', answer: { title: 'x' } },
      { type: 'REVIEW_DECISION', by: dj, reviewId: 'nope', accept: true },
      { type: 'PLAYBACK_REPORT', from: 'p9', commandId: 'c', roundNumber: 1, status: 'ready' },
      { type: 'PLAYBACK_REPORT', from: 'host', commandId: 'unknown', roundNumber: 1, status: 'playing' },
      { type: 'BUZZ', playerId: dj, windowId: h.round().buzzer.windowId!, buzzId: 'dj-buzz' },
      { type: 'BUZZ', playerId: a!, windowId: 'stale-window', buzzId: 'x1' },
      { type: 'KICK', by: b!, playerId: a! },
      { type: 'TRANSFER_HOST', by: a!, playerId: b! },
      { type: 'PLAY_AGAIN', by: 'host' },
      { type: 'RESUME', by: 'host' },
      { type: 'PLAYER_LATENCY', playerId: a!, latencyMs: Number.NaN },
      { type: 'SKIP_ROUND', by: 'system' },
    ]
    for (const command of rejected) {
      const before = observable(h)
      const version = h.engine.version()
      const result = h.cmd(command)
      expect(result.ok, command.type).toBe(false)
      expect(h.engine.version(), command.type).toBe(version)
      expect(observable(h), command.type).toBe(before)
    }
  })

  it('bumps the version on every observable change and not on no-ops', () => {
    const h = new Harness()
    const v0 = h.engine.version()
    h.ok({ type: 'PLAYER_LATENCY', playerId: 'p1', latencyMs: 42.4 })
    expect(h.engine.version()).toBe(v0 + 1)
    expect(h.pub().players.find((p) => p.id === 'p1')!.latencyMs).toBe(42)
    h.ok({ type: 'PLAYER_LATENCY', playerId: 'p1', latencyMs: 42.2 })
    expect(h.engine.version()).toBe(v0 + 1)
    h.ok({ type: 'PLAYER_CONNECTION', playerId: 'p1', connected: true })
    expect(h.engine.version()).toBe(v0 + 1)
    expect(h.tick()).toEqual([])
    expect(h.engine.version()).toBe(v0 + 1)
  })
})

describe('duplicate commands are idempotent', () => {
  it('re-sent buzz returns the same outcome without changes', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a, b] = h.nonDj()
    const windowId = h.round().buzzer.windowId!
    const first = h.cmd({ type: 'BUZZ', playerId: a!, windowId, buzzId: 'buzz-a' })
    expect(first.ok).toBe(true)
    const v = h.engine.version()
    // The winner's retry (phase already BUZZ_LOCKED) is acknowledged again, with the same outcome.
    expect(h.cmd({ type: 'BUZZ', playerId: a!, windowId, buzzId: 'buzz-a' })).toEqual({
      ok: true,
      effects: [],
      outcome: { buzz: { accepted: true, winnerId: a } },
    })
    const lost = h.cmd({ type: 'BUZZ', playerId: b!, windowId, buzzId: 'buzz-b' })
    expect(lost).toEqual({ ok: false, error: { code: 'BUZZER_LOCKED', message: `winner:${a}` } })
    expect(h.cmd({ type: 'BUZZ', playerId: b!, windowId, buzzId: 'buzz-b' })).toEqual(lost)
    expect(h.engine.version()).toBe(v)
  })

  it('re-submitted answers are ALREADY_SUBMITTED; decided reviews and repeated reports are DUPLICATE', () => {
    const h = new Harness({ settings: { validationMode: 'dj_review' } })
    h.start()
    const track = h.toListening()
    const [a] = h.nonDj()
    const attemptId = h.buzzAndAnswerPhase(a!)
    // A "close" (ambiguous) title goes to the DJ for review.
    expect(matchTitle(CLOSE_TITLE, keyOf(track)).verdict).toBe('close')
    expect(h.cmd({ type: 'SUBMIT_ANSWER', playerId: a!, attemptId, answer: { title: CLOSE_TITLE } }).ok).toBe(true)
    const v = h.engine.version()
    expect(h.err({ type: 'SUBMIT_ANSWER', playerId: a!, attemptId, answer: correctAnswer(track) })).toBe(
      'ALREADY_SUBMITTED',
    )
    const review = h.priv(h.dj()).dj!.reviews[0]!
    h.ok({ type: 'REVIEW_DECISION', by: h.dj(), reviewId: review.reviewId, accept: true })
    expect(h.err({ type: 'REVIEW_DECISION', by: h.dj(), reviewId: review.reviewId, accept: false })).toBe('DUPLICATE')
    expect(h.engine.version()).toBeGreaterThan(v)
    // Playback reports
    const play = h.lastPlayback('play')
    expect(
      h.err({
        type: 'PLAYBACK_REPORT',
        from: 'host',
        commandId: play.request.commandId,
        roundNumber: 1,
        status: 'playing',
      }),
    ).toBe('DUPLICATE')
  })

  it('duplicate joins are rejected', () => {
    const h = new Harness()
    expect(h.err({ type: 'PLAYER_JOIN', player: { id: 'p1', name: 'again', avatar: { emoji: 'x', hue: 1 } } })).toBe(
      'DUPLICATE',
    )
  })

  it('answers after the deadline are refused and the deadline submits an empty answer', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a] = h.nonDj()
    const attemptId = h.buzzAndAnswerPhase(a!)
    h.now = h.pub().deadline! + 1
    expect(h.err({ type: 'SUBMIT_ANSWER', playerId: a!, attemptId, answer: { title: 'late' } })).toBe('STALE')
    h.tick()
    expect(h.phase()).toBe('ANSWER_VALIDATION')
    expect(h.round().attempts[0]!.verdicts).toEqual({ title: 'not_attempted', artist: 'not_attempted', year: 'not_attempted' })
  })
})
