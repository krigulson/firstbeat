import { describe, expect, it } from 'vitest'
import type { DemoAudioSpec } from '@firstbeat/shared'
import {
  PATTERN_STEPS,
  buildPattern,
  clipPositionMs,
  degreeToSemitone,
  eventsInWindow,
  planStart,
  semitoneToFrequency,
  stepSeconds,
} from '../src/playback/synthMath'

const spec: DemoAudioSpec = { seed: 1234, bpm: 120, rootSemitone: -9, scale: 'minor', timbre: 'pluck' }

describe('pattern generation', () => {
  it('is deterministic for the same seed', () => {
    expect(buildPattern(spec)).toEqual(buildPattern({ ...spec }))
  })

  it('differs for a different seed', () => {
    expect(buildPattern({ ...spec, seed: 99 }).melody).not.toEqual(buildPattern(spec).melody)
  })

  it('keeps every event inside the loop and in key', () => {
    const p = buildPattern(spec)
    expect(p.steps).toBe(PATTERN_STEPS)
    for (const list of [p.melody, p.bass, p.chords, p.drums]) {
      expect(list.length).toBeGreaterThan(0)
      for (const e of list) {
        expect(e.step).toBeGreaterThanOrEqual(0)
        expect(e.step).toBeLessThan(PATTERN_STEPS)
      }
    }
  })
})

describe('music math', () => {
  it('converts semitones to frequency (A4 = 440 Hz)', () => {
    expect(semitoneToFrequency(0)).toBe(440)
    expect(semitoneToFrequency(12)).toBeCloseTo(880)
    expect(semitoneToFrequency(-12)).toBeCloseTo(220)
  })

  it('wraps scale degrees into octaves', () => {
    expect(degreeToSemitone('major', 0)).toBe(0)
    expect(degreeToSemitone('major', 7)).toBe(12)
    expect(degreeToSemitone('major', -1)).toBe(-1)
    expect(degreeToSemitone('pentatonic', 5)).toBe(12)
  })

  it('computes 16th-note step length from bpm (clamped)', () => {
    expect(stepSeconds(120)).toBeCloseTo(0.125)
    expect(stepSeconds(10)).toBeCloseTo(60 / 50 / 4)
  })
})

describe('scheduling', () => {
  const events = [{ step: 0 }, { step: 8 }]

  it('returns events in a window, looping the pattern', () => {
    // 120 bpm → 0.125 s/step; 64-step loop = 8 s
    const out = eventsInWindow(events, 64, 120, 0, 9)
    expect(out.map((e) => e.time)).toEqual([0, 1, 8])
  })

  it('excludes the window end and handles empty windows', () => {
    expect(eventsInWindow(events, 64, 120, 1, 1)).toEqual([])
    expect(eventsInWindow(events, 64, 120, 0.5, 1).length).toBe(0)
  })

  it('plans a future start at the server time converted with the clock offset', () => {
    // server is 1000 ms ahead; start at server 11_000 = client 10_000; client now 9_500
    const plan = planStart({ atServerTime: 11_000, clockOffsetMs: 1_000, clientNowMs: 9_500, contextNowSec: 50, fromClipMs: 0 })
    expect(plan.late).toBe(false)
    expect(plan.contextStartTime).toBeCloseTo(50.5)
    expect(plan.clipStartSec).toBe(0)
  })

  it('skips ahead when the start moment already passed (stays aligned with other devices)', () => {
    const plan = planStart({ atServerTime: 10_000, clockOffsetMs: 0, clientNowMs: 10_400, contextNowSec: 5, fromClipMs: 2_000, safetySec: 0.03 })
    expect(plan.late).toBe(true)
    expect(plan.contextStartTime).toBeCloseTo(5.03)
    expect(plan.clipStartSec).toBeCloseTo(2 + 0.4 + 0.03)
  })

  it('reports the clip position, clamped to the clip', () => {
    const plan = { contextStartTime: 10, clipStartSec: 1 }
    expect(clipPositionMs(9, plan, 15_000)).toBe(1_000)
    expect(clipPositionMs(12, plan, 15_000)).toBe(3_000)
    expect(clipPositionMs(100, plan, 15_000)).toBe(15_000)
  })
})
