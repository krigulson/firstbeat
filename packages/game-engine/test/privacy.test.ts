import { describe, expect, it } from 'vitest'
import type { Track } from '@firstbeat/shared'
import { CLOSE_TITLE, Harness, TIMINGS, correctAnswer, makeTrack } from './harness'

/** Strings that must never appear in a public payload before the round's reveal. */
function secretsOf(track: Track): string[] {
  return [track.title, ...track.artists, track.id, track.providerTrackId, track.artworkUrl!, `"year":${track.originalYear}`]
}

describe('privacy invariants (§9)', () => {
  it('no public snapshot or public event leaks the track, suggestions or answers before the reveal — across a whole game', () => {
    const h = new Harness({ players: 4, settings: { rounds: 3, validationMode: 'dj_review' } })
    let secrets: string[] = []
    let checks = 0
    const check = (x: Harness) => {
      const state = x.pub()
      if (!state.round || state.round.reveal) return
      const json = JSON.stringify(state)
      for (const secret of secrets) expect(json, `phase ${state.phase} leaks "${secret}"`).not.toContain(secret)
      checks++
    }
    h.observers.push(check)
    h.start()
    for (let r = 0; r < 3; r++) {
      const suggestions = [makeTrack(r * 3), makeTrack(r * 3 + 1), makeTrack(r * 3 + 2)]
      const track = suggestions[0]!
      secrets = [...suggestions.flatMap(secretsOf), CLOSE_TITLE, 'wrong guess text']
      h.toTrackSelection(suggestions)
      h.select(track)
      h.playClip()
      const [a, b] = h.nonDj()
      h.answerFully(a!, { title: r === 0 ? CLOSE_TITLE : 'wrong guess text', year: String(track.originalYear) })
      if (h.round().attempts[0]?.pendingReview) {
        const review = h.priv(h.dj()).dj!.reviews[0]!
        h.ok({ type: 'REVIEW_DECISION', by: h.dj(), reviewId: review.reviewId, accept: false })
      }
      h.advance(TIMINGS.answerResultMs)
      expect(h.phase()).toBe('STEAL')
      h.answerFully(b!, correctAnswer(track))
      h.advance(TIMINGS.answerResultMs)
      expect(h.phase()).toBe('TRACK_REVEAL')
      // After the reveal the track is public.
      expect(JSON.stringify(h.pub())).toContain(track.title)
      h.finishRound()
    }
    expect(h.phase()).toBe('GAME_COMPLETE')
    expect(checks).toBeGreaterThan(30)

    // Public events never carry hidden information.
    const allSecrets = Array.from({ length: 9 }, (_, i) => makeTrack(i)).flatMap((t) => [t.title, t.id, t.providerTrackId])
    for (const e of h.effectsOf('EVENT')) {
      const json = JSON.stringify(e)
      for (const secret of allSecrets) expect(json).not.toContain(secret)
    }
  })

  it('private state: DJ data only for the DJ, answer state only for the answerer, myAttempts only for the author', () => {
    const h = new Harness()
    h.start()
    const track = h.toListening()
    const [a, b] = h.nonDj()
    h.buzzAndAnswerPhase(a!)
    expect(h.priv(a!).answer).not.toBeNull()
    expect(h.priv(b!).answer).toBeNull()
    expect(h.priv(h.dj()).answer).toBeNull()
    h.submit(a!, { title: 'my secret guess' })
    expect(h.priv(a!).myAttempts).toEqual([{ attemptId: expect.any(String), answer: { title: 'my secret guess' }, awaitingVote: [] }])
    expect(h.priv(b!).myAttempts).toEqual([])
    for (const id of h.nonDj()) {
      const json = JSON.stringify(h.priv(id))
      expect(json).not.toContain(track.title)
      if (id !== a) expect(json).not.toContain('my secret guess')
    }
    expect(JSON.stringify(h.priv(h.dj()))).toContain(track.title)
    expect(() => h.priv('ghost')).toThrow()
  })

  it('demo playback effects go only to the controller; the public state never carries the clip', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const clip = h.priv(h.dj()).dj!.clip!
    expect(JSON.stringify(h.pub())).not.toContain(`"startMs":${clip.startMs}`)
    for (const e of h.effectsOf('PLAYBACK')) expect(e.target).toEqual({ kind: 'participant', id: 'host' })
  })
})
