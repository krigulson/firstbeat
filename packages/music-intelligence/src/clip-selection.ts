/**
 * Clip window selection.
 *
 * Chooses WHERE inside a recording the round's clip starts. The selector is a small pipeline of
 * pluggable strategies (see {@link ClipStrategy}): the first strategy that returns a window wins.
 * The default pipeline is duration-aware, seeded (deterministic for a given rng) and avoids
 * repeating windows that were already played for the same track.
 *
 * What this module deliberately does NOT do: it does not analyse audio and it does not claim to
 * find choruses, hooks or vocals. "Interesting" segments only enter through version-specific
 * curated markers ({@link ClipMarker}) or future authorized segment data plugged in as a strategy.
 */
import type { ClipWindow, Rng } from '@firstbeat/shared'
import type { ClipMarker, ClipSelectionInput } from './index'

// ───────────────────────────── Tunables ─────────────────────────────

/** Default tuning of the built-in strategies. All values are milliseconds or fractions. */
export const CLIP_SELECTION_DEFAULTS = {
  /** Skip at least this fraction of the track at the start (intro)… */
  introFraction: 0.12,
  /** …and never less than this many ms, when the track is long enough. */
  minIntroMs: 15_000,
  /** Skip at least this fraction at the end (outro / fade-out)… */
  outroFraction: 0.1,
  /** …and never less than this many ms, when the track is long enough. */
  minOutroMs: 20_000,
  /**
   * When intro + outro margins do not fit, margins shrink so that at least this fraction of the
   * free space (track length minus clip length) stays selectable for the random start.
   */
  minSelectableFraction: 0.5,
  /** Deterministic start (randomStart = false): min(fixedOffsetMs, fixedOffsetFraction × duration). */
  fixedOffsetMs: 30_000,
  fixedOffsetFraction: 0.25,
  /** Unknown duration: conservative start that fits in practically every song. */
  unknownDurationOffsetMs: 30_000,
  /** Unknown duration + randomStart: start is drawn from offset ± jitter. */
  unknownDurationJitterMs: 5_000,
} as const

/**
 * Starts are snapped to the coarsest grid that still leaves a choice: whole seconds are easy to cue
 * by hand in manual mode ("start at 1:23"), 100 ms is the fallback for very tight ranges.
 */
const QUANTIZATION_STEPS_MS = [1_000, 100, 1] as const

// ───────────────────────────── Extension point ─────────────────────────────

/** Validated, normalized selection request handed to every strategy. */
export interface ClipRequest {
  trackId: string
  /** Known duration of THIS recording (positive integer ms), or null when unknown/invalid. */
  durationMs: number | null
  /** Requested clip length (positive integer ms). */
  clipDurationMs: number
  /** Clip length that actually fits: min(clipDurationMs, durationMs) when the duration is known. */
  effectiveClipMs: number
  /**
   * Latest valid start so that the whole clip fits: durationMs − effectiveClipMs (≥ 0), or null
   * when the duration is unknown.
   */
  maxStartMs: number | null
  randomStart: boolean
  rng: Rng
  /** Valid previous starts for this track (finite, ≥ 0), sorted ascending. */
  previousStartsMs: number[]
  /** Markers authored for exactly this track id (version-specific) with a usable start. */
  markers: ClipMarker[]
}

/**
 * A clip selection strategy. Return a window to claim the request, or null to defer to the next
 * strategy in the pipeline.
 *
 * Extension ideas (not implemented — they need data FIRSTBEAT does not have today):
 * - authorized segment data from a provider/licensor → a strategy that turns segments into markers;
 * - difficulty estimation → a strategy that biases the start (e.g. intro = hard, refrain = easy)
 *   using version-specific markers, falling through (null) when no data exists;
 * - adaptive difficulty → a wrapper strategy that picks between the above per round based on how
 *   quickly the room has been answering.
 *
 * Strategies must be pure and use only `request.rng` for randomness so selection stays
 * deterministic for a given seed. The selector re-validates every returned window (see
 * {@link createClipSelector}), so a buggy strategy cannot produce a clip that runs past the end.
 */
export interface ClipStrategy {
  /** Stable name for diagnostics/tests. */
  readonly name: string
  select(request: ClipRequest): ClipWindow | null
}

/** Builds a selector from an ordered strategy pipeline. Throws if no strategy claims a request. */
export function createClipSelector(
  strategies: readonly ClipStrategy[],
): (input: ClipSelectionInput) => ClipWindow {
  return (input) => {
    const request = normalizeRequest(input)
    for (const strategy of strategies) {
      const window = strategy.select(request)
      if (window) return enforceFit(window, request)
    }
    throw new Error(`No clip strategy produced a window for track ${request.trackId}`)
  }
}

// ───────────────────────────── Built-in strategies ─────────────────────────────

/** Track not longer than the clip: play it from the beginning, clip shortened to the track. */
export const shortTrackStrategy: ClipStrategy = {
  name: 'short_track',
  select(r) {
    if (r.durationMs == null || r.durationMs > r.clipDurationMs) return null
    return { startMs: 0, durationMs: r.durationMs, strategy: 'fixed_offset' }
  },
}

/**
 * Curated, version-specific markers. Random pick among the best candidates (randomStart), or the
 * earliest marker (deterministic mode). Preference: the whole clip fits > not overlapping a
 * previously played window.
 */
export const curatedMarkerStrategy: ClipStrategy = {
  name: 'curated_marker',
  select(r) {
    if (r.markers.length === 0) return null
    const fits = (m: ClipMarker) => r.maxStartMs == null || m.startMs <= r.maxStartMs
    const fresh = (m: ClipMarker) => !overlapsAny(m.startMs, r.previousStartsMs, r.effectiveClipMs)
    const tiers = [
      r.markers.filter((m) => fits(m) && fresh(m)),
      r.markers.filter(fits),
      r.markers.filter(fresh),
      r.markers,
    ]
    const pool = tiers.find((t) => t.length > 0) ?? r.markers
    const sorted = [...pool].sort((a, b) => a.startMs - b.startMs)
    const marker = r.randomStart ? sorted[pickIndex(r.rng, sorted.length)]! : sorted[0]!
    const startMs = r.maxStartMs == null ? marker.startMs : Math.min(marker.startMs, r.maxStartMs)
    return { startMs, durationMs: r.effectiveClipMs, strategy: 'curated_marker' }
  },
}

/** Unknown duration: conservative early offset (+ small jitter when randomStart). */
export const unknownDurationStrategy: ClipStrategy = {
  name: 'fallback_unknown_duration',
  select(r) {
    if (r.durationMs != null) return null
    const base = CLIP_SELECTION_DEFAULTS.unknownDurationOffsetMs
    if (!r.randomStart) {
      return { startMs: base, durationMs: r.effectiveClipMs, strategy: 'fallback_unknown_duration' }
    }
    const jitter = CLIP_SELECTION_DEFAULTS.unknownDurationJitterMs
    const range: Interval = [Math.max(0, base - jitter), base + jitter]
    const startMs = pickAvoiding(r, [range])
    return { startMs, durationMs: r.effectiveClipMs, strategy: 'fallback_unknown_duration' }
  },
}

/**
 * Deterministic early offset: min(30 s, 25 % of the track), snapped to whole seconds and clamped so
 * the clip fits. If that window was already played, steps forward (then backward) by whole clip
 * lengths to the first window that does not overlap a previous one.
 */
export const fixedOffsetStrategy: ClipStrategy = {
  name: 'fixed_offset',
  select(r) {
    if (r.randomStart || r.durationMs == null || r.maxStartMs == null) return null
    const { fixedOffsetMs, fixedOffsetFraction } = CLIP_SELECTION_DEFAULTS
    const maxStart = r.maxStartMs
    const base = floorTo(
      Math.min(fixedOffsetMs, fixedOffsetFraction * r.durationMs, maxStart),
      1_000,
    )
    const candidates: number[] = [base]
    for (let s = base + r.effectiveClipMs; s <= maxStart; s += r.effectiveClipMs) candidates.push(s)
    for (let s = base - r.effectiveClipMs; s >= 0; s -= r.effectiveClipMs) candidates.push(s)
    const startMs =
      candidates.find((s) => !overlapsAny(s, r.previousStartsMs, r.effectiveClipMs)) ?? base
    return { startMs, durationMs: r.effectiveClipMs, strategy: 'fixed_offset' }
  },
}

/**
 * Random window that avoids the intro and outro. Margins: intro ≥ max(15 s, 12 %), outro ≥
 * max(20 s, 10 %). For short tracks the margins shrink proportionally so at least half of the free
 * space remains selectable. Previously played windows are avoided first inside the preferred
 * range, then anywhere in the track; if every position overlaps, the start farthest from all
 * previous starts is used.
 */
export const randomWindowStrategy: ClipStrategy = {
  name: 'random_window',
  select(r) {
    if (r.durationMs == null || r.maxStartMs == null) return null
    const preferred = preferredStartRange(r.durationMs, r.maxStartMs)
    const startMs = pickAvoiding(r, [preferred, [0, r.maxStartMs]])
    return { startMs, durationMs: r.effectiveClipMs, strategy: 'random_window' }
  },
}

/** Default pipeline used by {@link selectClipWindow}. Order matters. */
export const DEFAULT_CLIP_STRATEGIES: readonly ClipStrategy[] = [
  shortTrackStrategy,
  curatedMarkerStrategy,
  unknownDurationStrategy,
  fixedOffsetStrategy,
  randomWindowStrategy,
]

/**
 * Chooses the clip window for a round. Deterministic for a given rng sequence; never returns a
 * window that runs past the end of a track of known duration.
 */
export const selectClipWindow: (input: ClipSelectionInput) => ClipWindow =
  createClipSelector(DEFAULT_CLIP_STRATEGIES)

// ───────────────────────────── Internals ─────────────────────────────

type Interval = readonly [lo: number, hi: number]

function normalizeRequest(input: ClipSelectionInput): ClipRequest {
  if (!Number.isFinite(input.clipDurationMs) || input.clipDurationMs <= 0) {
    throw new RangeError(
      `clipDurationMs must be a positive finite number, got ${input.clipDurationMs}`,
    )
  }
  const clipDurationMs = Math.max(1, Math.round(input.clipDurationMs))
  const durationMs =
    input.durationMs != null && Number.isFinite(input.durationMs) && input.durationMs >= 1
      ? Math.round(input.durationMs)
      : null
  const effectiveClipMs = durationMs == null ? clipDurationMs : Math.min(clipDurationMs, durationMs)
  const maxStartMs = durationMs == null ? null : durationMs - effectiveClipMs
  const previousStartsMs = (input.previousStartsMs ?? [])
    .filter((p) => Number.isFinite(p) && p >= 0)
    .map((p) => Math.round(p))
    .sort((a, b) => a - b)
  const markers = (input.markers ?? [])
    .filter(
      (m) =>
        m.trackId === input.trackId &&
        Number.isFinite(m.startMs) &&
        m.startMs >= 0 &&
        (durationMs == null || m.startMs < durationMs),
    )
    .map((m) => ({ ...m, startMs: Math.round(m.startMs) }))
  return {
    trackId: input.trackId,
    durationMs,
    clipDurationMs,
    effectiveClipMs,
    maxStartMs,
    randomStart: input.randomStart,
    rng: input.rng,
    previousStartsMs,
    markers,
  }
}

/** Safety net for custom strategies: integer ms, inside the track, clip shortened to what fits. */
function enforceFit(window: ClipWindow, r: ClipRequest): ClipWindow {
  let startMs = Number.isFinite(window.startMs) ? Math.max(0, Math.round(window.startMs)) : 0
  let durationMs =
    Number.isFinite(window.durationMs) && window.durationMs >= 1
      ? Math.round(window.durationMs)
      : r.effectiveClipMs
  if (r.durationMs != null) {
    durationMs = Math.min(durationMs, r.durationMs)
    startMs = Math.min(startMs, r.durationMs - durationMs)
  }
  return { startMs, durationMs, strategy: window.strategy }
}

function preferredStartRange(durationMs: number, maxStartMs: number): Interval {
  const d = CLIP_SELECTION_DEFAULTS
  const intro = Math.max(d.minIntroMs, d.introFraction * durationMs)
  const outro = Math.max(d.minOutroMs, d.outroFraction * durationMs)
  // Shrink both margins by the same factor when they would eat more than
  // (1 − minSelectableFraction) of the free space. Continuous in the track duration.
  const shrink = Math.min(1, ((1 - d.minSelectableFraction) * maxStartMs) / (intro + outro))
  return [intro * shrink, maxStartMs - outro * shrink]
}

/**
 * Picks a quantized random start inside the first range that still has room after removing
 * windows overlapping previous starts. Falls back to the position farthest from all previous starts.
 */
function pickAvoiding(r: ClipRequest, ranges: readonly Interval[]): number {
  for (const range of ranges) {
    const free = subtractForbidden(range, r.previousStartsMs, r.effectiveClipMs)
    const picked = pickQuantized(r.rng, free)
    if (picked != null) return picked
  }
  const widest = ranges[ranges.length - 1]!
  return farthestFrom(widest, r.previousStartsMs)
}

/** Removes the open zones (p − clip, p + clip) in which a window would overlap a previous one. */
function subtractForbidden(
  range: Interval,
  previous: readonly number[],
  clipMs: number,
): Interval[] {
  let pieces: Interval[] = [range]
  for (const p of previous) {
    const zoneLo = p - clipMs
    const zoneHi = p + clipMs
    const next: Interval[] = []
    for (const [lo, hi] of pieces) {
      if (zoneHi <= lo || zoneLo >= hi) {
        next.push([lo, hi])
        continue
      }
      if (zoneLo >= lo) next.push([lo, zoneLo])
      if (zoneHi <= hi) next.push([zoneHi, hi])
    }
    pieces = next
  }
  return pieces.filter(([lo, hi]) => hi >= lo)
}

/** Uniform pick over the grid points of the coarsest step that has any. One rng() call. */
function pickQuantized(rng: Rng, intervals: readonly Interval[]): number | null {
  for (const step of QUANTIZATION_STEPS_MS) {
    const grids = intervals
      .map(([lo, hi]) => {
        const first = Math.ceil(lo / step)
        const last = Math.floor(hi / step)
        return { first, count: last - first + 1 }
      })
      .filter((g) => g.count > 0)
    const total = grids.reduce((sum, g) => sum + g.count, 0)
    if (total === 0) continue
    let k = pickIndex(rng, total)
    for (const g of grids) {
      if (k < g.count) return (g.first + k) * step
      k -= g.count
    }
  }
  return null
}

/** Deterministic max-min-distance position inside a range (used when every position overlaps). */
function farthestFrom(range: Interval, previous: readonly number[]): number {
  const [lo, hi] = range
  const candidates = [lo, hi]
  for (let i = 0; i + 1 < previous.length; i++) {
    const mid = (previous[i]! + previous[i + 1]!) / 2
    if (mid > lo && mid < hi) candidates.push(mid)
  }
  let best = lo
  let bestDistance = -1
  for (const c of candidates) {
    const distance = previous.length === 0 ? 0 : Math.min(...previous.map((p) => Math.abs(c - p)))
    if (distance > bestDistance) {
      best = c
      bestDistance = distance
    }
  }
  // Snap inside the range without leaving it.
  const snapped = floorTo(best, 100)
  return snapped >= lo ? snapped : Math.ceil(lo)
}

function overlapsAny(startMs: number, previous: readonly number[], clipMs: number): boolean {
  return previous.some((p) => Math.abs(startMs - p) < clipMs)
}

function pickIndex(rng: Rng, length: number): number {
  return Math.min(length - 1, Math.max(0, Math.floor(rng() * length)))
}

function floorTo(value: number, step: number): number {
  return Math.floor(value / step) * step
}
