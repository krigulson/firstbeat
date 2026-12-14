/**
 * Pure, deterministic parts of the demo synthesizer (unit-tested).
 *
 * The demo synth plays a procedurally generated loop derived ONLY from the opaque
 * DemoAudioSpec seed. It is placeholder audio — never the real recording.
 */
import { createSeededRng, type DemoAudioSpec, type Rng } from '@firstbeat/shared'

export const STEPS_PER_BAR = 16
export const PATTERN_BARS = 4
export const PATTERN_STEPS = STEPS_PER_BAR * PATTERN_BARS

export type ScaleName = DemoAudioSpec['scale']

const SCALES: Record<ScaleName, readonly number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  pentatonic: [0, 2, 4, 7, 9],
}

export function scaleIntervals(scale: ScaleName): readonly number[] {
  return SCALES[scale]
}

/** Semitone (relative to the key root) of a scale degree; degrees wrap into higher/lower octaves. */
export function degreeToSemitone(scale: ScaleName, degree: number): number {
  const steps = SCALES[scale]
  const len = steps.length
  const octave = Math.floor(degree / len)
  const idx = ((degree % len) + len) % len
  return octave * 12 + steps[idx]!
}

/** Frequency of a semitone offset from A4 = 440 Hz. */
export function semitoneToFrequency(semitone: number): number {
  return 440 * 2 ** (semitone / 12)
}

/** Duration of one 16th-note step in seconds. */
export function stepSeconds(bpm: number): number {
  const safe = Math.min(220, Math.max(50, bpm))
  return 60 / safe / 4
}

export interface NoteEvent {
  step: number
  lengthSteps: number
  /** Semitones from A4 (already includes the key's rootSemitone). */
  semitone: number
  velocity: number
}

export type DrumKind = 'kick' | 'snare' | 'hat'

export interface DrumEvent {
  step: number
  kind: DrumKind
  velocity: number
}

export interface Pattern {
  steps: number
  melody: NoteEvent[]
  bass: NoteEvent[]
  chords: NoteEvent[]
  drums: DrumEvent[]
}

/** Common pop progressions as 0-based scale degrees (I–V–vi–IV etc.). */
const PROGRESSIONS: readonly (readonly number[])[] = [
  [0, 4, 5, 3],
  [0, 5, 3, 4],
  [5, 3, 0, 4],
  [0, 3, 4, 3],
  [0, 3, 5, 4],
]

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!
}

/** Builds a 4-bar loop. Same spec → identical pattern (deterministic from the seed). */
export function buildPattern(spec: DemoAudioSpec): Pattern {
  const rng = createSeededRng(spec.seed)
  const scale = spec.scale
  const root = spec.rootSemitone
  const progression = pick(rng, PROGRESSIONS)
  const melody: NoteEvent[] = []
  const bass: NoteEvent[] = []
  const chords: NoteEvent[] = []
  const drums: DrumEvent[] = []

  // ── motif: two bars generated, then repeated with a varied ending (catchy, loopable) ──
  const density = 0.35 + rng() * 0.3
  const motif: NoteEvent[] = []
  let degree = pick(rng, [0, 2, 4])
  for (let step = 0; step < STEPS_PER_BAR * 2; step++) {
    const strong = step % 4 === 0
    const offbeat = step % 2 === 1
    const chance = strong ? density + 0.25 : offbeat ? density * 0.45 : density
    if (rng() >= chance) continue
    degree += pick(rng, [-2, -1, -1, 0, 1, 1, 2, 3])
    degree = Math.max(-2, Math.min(9, degree))
    const lengthSteps = strong && rng() < 0.4 ? 2 : 1
    motif.push({ step, lengthSteps, semitone: root + degreeToSemitone(scale, degree), velocity: strong ? 0.9 : 0.7 })
  }
  if (motif.length === 0) motif.push({ step: 0, lengthSteps: 2, semitone: root, velocity: 0.9 })
  for (const n of motif) melody.push(n)
  for (const n of motif) {
    const step = n.step + STEPS_PER_BAR * 2
    const lastBar = step >= STEPS_PER_BAR * 3
    const variation = lastBar && rng() < 0.5 ? pick(rng, [-2, -1, 1, 2]) : 0
    const shift = variation === 0 ? 0 : degreeToSemitone(scale, variation)
    melody.push({ ...n, step, semitone: n.semitone + shift })
  }

  // ── harmony: one chord per bar (triad from the progression), bass on the chord root ──
  const bassRhythm = pick(rng, [
    [0, 8],
    [0, 6, 8, 14],
    [0, 4, 8, 12],
    [0, 3, 8, 11],
  ] as const)
  for (let bar = 0; bar < PATTERN_BARS; bar++) {
    const chordDegree = progression[bar % progression.length]!
    const barStart = bar * STEPS_PER_BAR
    for (const offset of [0, 2, 4]) {
      chords.push({
        step: barStart,
        lengthSteps: STEPS_PER_BAR,
        semitone: root - 12 + degreeToSemitone(scale, chordDegree + offset),
        velocity: 0.35,
      })
    }
    bassRhythm.forEach((s, i) => {
      const octaveJump = i % 2 === 1 && rng() < 0.3 ? 12 : 0
      bass.push({
        step: barStart + s,
        lengthSteps: 2,
        semitone: root - 24 + degreeToSemitone(scale, chordDegree) + octaveJump,
        velocity: i === 0 ? 1 : 0.8,
      })
    })
  }

  // ── drums ──
  const kickExtra = rng() < 0.5
  const sixteenthHats = rng() < 0.4
  for (let step = 0; step < PATTERN_STEPS; step++) {
    const inBar = step % STEPS_PER_BAR
    if (inBar === 0 || inBar === 8 || (kickExtra && inBar === 10)) drums.push({ step, kind: 'kick', velocity: 1 })
    if (inBar === 4 || inBar === 12) drums.push({ step, kind: 'snare', velocity: 0.85 })
    if (sixteenthHats || step % 2 === 0) drums.push({ step, kind: 'hat', velocity: step % 4 === 2 ? 0.7 : 0.4 })
  }

  return { steps: PATTERN_STEPS, melody, bass, chords, drums }
}

export interface ScheduledEvent<T> {
  /** Seconds from clip position 0. */
  time: number
  event: T
}

/**
 * Events whose start falls in [fromSec, toSec) of clip time, looping the pattern.
 * Clip time 0 = first step of the pattern.
 */
export function eventsInWindow<T extends { step: number }>(
  events: readonly T[],
  patternSteps: number,
  bpm: number,
  fromSec: number,
  toSec: number,
): ScheduledEvent<T>[] {
  if (toSec <= fromSec || events.length === 0) return []
  const step = stepSeconds(bpm)
  const loopSec = patternSteps * step
  const out: ScheduledEvent<T>[] = []
  const firstLoop = Math.floor(Math.max(0, fromSec) / loopSec)
  const lastLoop = Math.floor(toSec / loopSec)
  for (let loop = firstLoop; loop <= lastLoop; loop++) {
    for (const e of events) {
      const time = loop * loopSec + e.step * step
      if (time >= fromSec && time < toSec) out.push({ time, event: e })
    }
  }
  return out.sort((a, b) => a.time - b.time)
}

export interface StartPlan {
  /** AudioContext time at which clip playback begins. */
  contextStartTime: number
  /** Clip position (seconds) that is heard at contextStartTime. */
  clipStartSec: number
  /** True when the requested server time had already passed (we skip ahead to stay in sync). */
  late: boolean
}

/**
 * Converts a server-time start (`atServerTime`) into an AudioContext start time.
 * clientStart = atServerTime − clockOffset. If that moment already passed, start almost
 * immediately and skip forward by the lateness so every device stays aligned to server time.
 */
export function planStart(input: {
  atServerTime: number
  clockOffsetMs: number
  clientNowMs: number
  contextNowSec: number
  fromClipMs: number
  /** Safety margin for scheduling (seconds). */
  safetySec?: number
}): StartPlan {
  const safety = input.safetySec ?? 0.03
  const clientStartMs = input.atServerTime - input.clockOffsetMs
  const delaySec = (clientStartMs - input.clientNowMs) / 1000
  const fromSec = Math.max(0, input.fromClipMs / 1000)
  if (delaySec >= safety) {
    return { contextStartTime: input.contextNowSec + delaySec, clipStartSec: fromSec, late: false }
  }
  const lateness = safety - delaySec
  return { contextStartTime: input.contextNowSec + safety, clipStartSec: fromSec + lateness, late: true }
}

/** Clip position in ms at a given AudioContext time, clamped to [0, clipDurationMs]. */
export function clipPositionMs(
  contextTime: number,
  plan: Pick<StartPlan, 'contextStartTime' | 'clipStartSec'>,
  clipDurationMs: number,
): number {
  const pos = (plan.clipStartSec + Math.max(0, contextTime - plan.contextStartTime)) * 1000
  return Math.max(0, Math.min(clipDurationMs, Math.round(pos)))
}
