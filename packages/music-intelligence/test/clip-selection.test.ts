import { createSeededRng } from '@firstbeat/shared'
import type { ClipWindow } from '@firstbeat/shared'
import { describe, expect, it } from 'vitest'
import {
  CLIP_SELECTION_DEFAULTS,
  DEFAULT_CLIP_STRATEGIES,
  createClipSelector,
  selectClipWindow,
} from '../src'
import type { ClipSelectionInput, ClipStrategy } from '../src'

const SEC = 1_000
const MIN = 60 * SEC

function input(overrides: Partial<ClipSelectionInput> = {}): ClipSelectionInput {
  return {
    trackId: 'builtin:test-track',
    durationMs: 3.5 * MIN,
    clipDurationMs: 10 * SEC,
    randomStart: true,
    rng: createSeededRng(42),
    ...overrides,
  }
}

function assertFits(w: ClipWindow, durationMs: number | null, clipMs: number): void {
  expect(Number.isInteger(w.startMs)).toBe(true)
  expect(Number.isInteger(w.durationMs)).toBe(true)
  expect(w.startMs).toBeGreaterThanOrEqual(0)
  if (durationMs == null) {
    expect(w.durationMs).toBe(clipMs)
  } else {
    expect(w.durationMs).toBe(Math.min(clipMs, durationMs))
    expect(w.startMs + w.durationMs).toBeLessThanOrEqual(durationMs)
  }
}

describe('selectClipWindow — known duration, random start', () => {
  it('avoids intro and outro margins on a normal-length track', () => {
    const duration = 3.5 * MIN // 210 s → intro max(15 s, 25.2 s), outro max(20 s, 21 s)
    for (let seed = 0; seed < 500; seed++) {
      const w = selectClipWindow(input({ durationMs: duration, rng: createSeededRng(seed) }))
      expect(w.strategy).toBe('random_window')
      expect(w.startMs).toBeGreaterThanOrEqual(25_200)
      expect(w.startMs + w.durationMs).toBeLessThanOrEqual(duration - 21_000)
      expect(w.startMs % SEC).toBe(0)
    }
  })

  it('uses the absolute minimum margins when the percentage is smaller', () => {
    const duration = 100 * SEC // 12 % = 12 s < 15 s; 10 % = 10 s < 20 s
    for (let seed = 0; seed < 200; seed++) {
      const w = selectClipWindow(input({ durationMs: duration, rng: createSeededRng(seed) }))
      expect(w.startMs).toBeGreaterThanOrEqual(15_000)
      expect(w.startMs + w.durationMs).toBeLessThanOrEqual(duration - 20_000)
    }
  })

  it('shrinks margins gracefully on short tracks but keeps the clip inside the track', () => {
    const duration = 60 * SEC
    const clip = 30 * SEC
    const starts = new Set<number>()
    for (let seed = 0; seed < 300; seed++) {
      const w = selectClipWindow(
        input({ durationMs: duration, clipDurationMs: clip, rng: createSeededRng(seed) }),
      )
      assertFits(w, duration, clip)
      expect(w.strategy).toBe('random_window')
      starts.add(w.startMs)
    }
    // Margins shrank but there is still a real choice of start positions.
    expect(starts.size).toBeGreaterThan(5)
    expect(Math.min(...starts)).toBeGreaterThan(0)
  })

  it('starts at 0 and shortens the clip when the track is shorter than the clip', () => {
    const w = selectClipWindow(input({ durationMs: 7 * SEC, clipDurationMs: 10 * SEC }))
    expect(w).toEqual({ startMs: 0, durationMs: 7 * SEC, strategy: 'fixed_offset' })
  })

  it('handles a track exactly as long as the clip', () => {
    const w = selectClipWindow(input({ durationMs: 10 * SEC, clipDurationMs: 10 * SEC }))
    expect(w).toEqual({ startMs: 0, durationMs: 10 * SEC, strategy: 'fixed_offset' })
  })

  it('is deterministic for a given seed and varies across seeds', () => {
    const a = selectClipWindow(input({ rng: createSeededRng(7) }))
    const b = selectClipWindow(input({ rng: createSeededRng(7) }))
    expect(a).toEqual(b)
    const distinct = new Set(
      Array.from(
        { length: 50 },
        (_, seed) => selectClipWindow(input({ rng: createSeededRng(seed) })).startMs,
      ),
    )
    expect(distinct.size).toBeGreaterThan(20)
  })

  it('falls back to 100 ms steps when the selectable range is narrower than a second', () => {
    // 10.6 s track, 10 s clip → only 600 ms of slack.
    const duration = 10_600
    for (let seed = 0; seed < 50; seed++) {
      const w = selectClipWindow(input({ durationMs: duration, rng: createSeededRng(seed) }))
      assertFits(w, duration, 10 * SEC)
      expect(w.startMs % 100).toBe(0)
    }
  })
})

describe('selectClipWindow — previous starts', () => {
  it('does not overlap previously played windows when there is room', () => {
    const clip = 15 * SEC
    for (let seed = 0; seed < 300; seed++) {
      const rng = createSeededRng(seed)
      const previous: number[] = []
      for (let round = 0; round < 4; round++) {
        const w = selectClipWindow(
          input({ durationMs: 4 * MIN, clipDurationMs: clip, rng, previousStartsMs: previous }),
        )
        for (const p of previous) expect(Math.abs(w.startMs - p)).toBeGreaterThanOrEqual(clip)
        previous.push(w.startMs)
      }
    }
  })

  it('leaves the preferred range before repeating a window', () => {
    // 60 s track, 20 s clip; the preferred range is fully blocked by previous windows.
    const duration = 60 * SEC
    const clip = 20 * SEC
    const previous = [10 * SEC, 20 * SEC]
    for (let seed = 0; seed < 100; seed++) {
      const w = selectClipWindow(
        input({
          durationMs: duration,
          clipDurationMs: clip,
          previousStartsMs: previous,
          rng: createSeededRng(seed),
        }),
      )
      assertFits(w, duration, clip)
      for (const p of previous) expect(Math.abs(w.startMs - p)).toBeGreaterThanOrEqual(clip)
    }
  })

  it('picks the position farthest from previous starts when everything overlaps', () => {
    const duration = 30 * SEC
    const clip = 20 * SEC // maxStart = 10 s; every start overlaps a window at 5 s
    const w = selectClipWindow(
      input({ durationMs: duration, clipDurationMs: clip, previousStartsMs: [5 * SEC] }),
    )
    assertFits(w, duration, clip)
    expect([0, 10 * SEC]).toContain(w.startMs)
  })

  it('ignores invalid previous starts', () => {
    const w = selectClipWindow(
      input({ previousStartsMs: [Number.NaN, -5, Number.POSITIVE_INFINITY] }),
    )
    assertFits(w, 3.5 * MIN, 10 * SEC)
  })
})

describe('selectClipWindow — fixed offset (randomStart: false)', () => {
  it('uses min(30 s, 25 %) snapped to whole seconds', () => {
    expect(selectClipWindow(input({ randomStart: false, durationMs: 3.5 * MIN }))).toEqual({
      startMs: 30 * SEC,
      durationMs: 10 * SEC,
      strategy: 'fixed_offset',
    })
    // 25 % of 62.345 s = 15.586 s → 15 s
    expect(selectClipWindow(input({ randomStart: false, durationMs: 62_345 })).startMs).toBe(
      15 * SEC,
    )
  })

  it('is independent of the rng', () => {
    const a = selectClipWindow(input({ randomStart: false, rng: createSeededRng(1) }))
    const b = selectClipWindow(input({ randomStart: false, rng: () => 0.999 }))
    expect(a).toEqual(b)
  })

  it('clamps so the clip fits', () => {
    const w = selectClipWindow(
      input({ randomStart: false, durationMs: 35 * SEC, clipDurationMs: 30 * SEC }),
    )
    assertFits(w, 35 * SEC, 30 * SEC)
    expect(w.strategy).toBe('fixed_offset')
  })

  it('steps by whole clip lengths to avoid a previously played window', () => {
    const w = selectClipWindow(input({ randomStart: false, previousStartsMs: [30 * SEC] }))
    expect(w.startMs).toBe(40 * SEC)
    const w2 = selectClipWindow(
      input({ randomStart: false, previousStartsMs: [30 * SEC, 40 * SEC] }),
    )
    expect(w2.startMs).toBe(50 * SEC)
  })
})

describe('selectClipWindow — unknown duration', () => {
  it('uses a conservative fixed offset when not random', () => {
    expect(selectClipWindow(input({ durationMs: null, randomStart: false }))).toEqual({
      startMs: CLIP_SELECTION_DEFAULTS.unknownDurationOffsetMs,
      durationMs: 10 * SEC,
      strategy: 'fallback_unknown_duration',
    })
  })

  it('adds only a small whole-second jitter when random', () => {
    const { unknownDurationOffsetMs: base, unknownDurationJitterMs: jitter } =
      CLIP_SELECTION_DEFAULTS
    for (let seed = 0; seed < 200; seed++) {
      const w = selectClipWindow(input({ durationMs: null, rng: createSeededRng(seed) }))
      expect(w.strategy).toBe('fallback_unknown_duration')
      expect(w.startMs).toBeGreaterThanOrEqual(base - jitter)
      expect(w.startMs).toBeLessThanOrEqual(base + jitter)
      expect(w.startMs % SEC).toBe(0)
      expect(w.durationMs).toBe(10 * SEC)
    }
  })

  it('treats invalid durations as unknown', () => {
    for (const durationMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(selectClipWindow(input({ durationMs })).strategy).toBe('fallback_unknown_duration')
    }
  })
})

describe('selectClipWindow — curated markers', () => {
  const trackId = 'builtin:test-track'

  it('only uses markers authored for this exact track id', () => {
    const w = selectClipWindow(
      input({ markers: [{ trackId: 'builtin:test-track-remaster', startMs: 61_000 }] }),
    )
    expect(w.strategy).toBe('random_window')
  })

  it('picks one of the markers at random', () => {
    const markers = [
      { trackId, startMs: 45_000, label: 'verse 2' },
      { trackId, startMs: 62_500, label: 'refrain' },
      { trackId, startMs: 120_000 },
    ]
    const seen = new Set<number>()
    for (let seed = 0; seed < 100; seed++) {
      const w = selectClipWindow(input({ markers, rng: createSeededRng(seed) }))
      expect(w.strategy).toBe('curated_marker')
      seen.add(w.startMs)
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([45_000, 62_500, 120_000])
  })

  it('uses the earliest marker deterministically when randomStart is false', () => {
    const markers = [
      { trackId, startMs: 90_000 },
      { trackId, startMs: 50_000 },
    ]
    expect(selectClipWindow(input({ markers, randomStart: false })).startMs).toBe(50_000)
  })

  it('prefers markers that fit and were not played yet', () => {
    const markers = [
      { trackId, startMs: 50_000 },
      { trackId, startMs: 205_000 }, // clip would run past the 210 s end
      { trackId, startMs: 100_000 },
    ]
    for (let seed = 0; seed < 50; seed++) {
      const w = selectClipWindow(
        input({ markers, previousStartsMs: [50_000], rng: createSeededRng(seed) }),
      )
      expect(w.startMs).toBe(100_000)
    }
  })

  it('clamps a marker so the clip still fits when no other marker is usable', () => {
    const w = selectClipWindow(input({ markers: [{ trackId, startMs: 205_000 }] }))
    expect(w).toEqual({ startMs: 200_000, durationMs: 10 * SEC, strategy: 'curated_marker' })
  })

  it('ignores markers outside the track', () => {
    const w = selectClipWindow(
      input({
        markers: [
          { trackId, startMs: 999_000 },
          { trackId, startMs: -1 },
        ],
      }),
    )
    expect(w.strategy).toBe('random_window')
  })
})

describe('selectClipWindow — validation', () => {
  it('rejects a non-positive or non-finite clip duration', () => {
    expect(() => selectClipWindow(input({ clipDurationMs: 0 }))).toThrow(RangeError)
    expect(() => selectClipWindow(input({ clipDurationMs: Number.NaN }))).toThrow(RangeError)
  })

  it('tolerates an rng that returns values at the edge of [0, 1)', () => {
    const w = selectClipWindow(input({ rng: () => 0.9999999999 }))
    assertFits(w, 3.5 * MIN, 10 * SEC)
    const w0 = selectClipWindow(input({ rng: () => 0 }))
    assertFits(w0, 3.5 * MIN, 10 * SEC)
  })
})

describe('selectClipWindow — property checks', () => {
  it('always returns a window that fits, for many seeds, durations and clip lengths', () => {
    const meta = createSeededRng(2026)
    for (let i = 0; i < 5_000; i++) {
      const durationMs = meta() < 0.1 ? null : Math.round(1_000 + meta() * 15 * MIN)
      const clipDurationMs = Math.round(5_000 + meta() * 25_000)
      const randomStart = meta() < 0.8
      const previousStartsMs = Array.from({ length: Math.floor(meta() * 4) }, () =>
        Math.round(meta() * (durationMs ?? 5 * MIN)),
      )
      const markers =
        meta() < 0.2
          ? [{ trackId: 't', startMs: Math.round(meta() * (durationMs ?? 5 * MIN)) }]
          : undefined
      const req: ClipSelectionInput = {
        trackId: 't',
        durationMs,
        clipDurationMs,
        randomStart,
        rng: createSeededRng(i),
        previousStartsMs,
        markers,
      }
      const w = selectClipWindow(req)
      assertFits(w, durationMs, clipDurationMs)
      // Deterministic for the same seed.
      expect(selectClipWindow({ ...req, rng: createSeededRng(i) })).toEqual(w)
    }
  })
})

describe('createClipSelector — extension point', () => {
  it('lets a custom strategy claim requests before the defaults', () => {
    const intro: ClipStrategy = {
      name: 'always_intro',
      select: (r) => ({ startMs: 0, durationMs: r.effectiveClipMs, strategy: 'fixed_offset' }),
    }
    const select = createClipSelector([intro, ...DEFAULT_CLIP_STRATEGIES])
    expect(select(input())).toEqual({ startMs: 0, durationMs: 10 * SEC, strategy: 'fixed_offset' })
  })

  it('falls through to the defaults when a strategy returns null', () => {
    const noop: ClipStrategy = { name: 'noop', select: () => null }
    const select = createClipSelector([noop, ...DEFAULT_CLIP_STRATEGIES])
    expect(select(input({ rng: createSeededRng(3) }))).toEqual(
      selectClipWindow(input({ rng: createSeededRng(3) })),
    )
  })

  it('clamps windows from misbehaving strategies so they still fit', () => {
    const broken: ClipStrategy = {
      name: 'broken',
      select: () => ({ startMs: 10 * MIN, durationMs: 99 * MIN, strategy: 'random_window' }),
    }
    const w = createClipSelector([broken])(input({ durationMs: 3 * MIN }))
    assertFits(w, 3 * MIN, 3 * MIN)
  })

  it('throws when no strategy claims the request', () => {
    expect(() => createClipSelector([])(input())).toThrow(/No clip strategy/)
  })
})
