/**
 * Procedural WebAudio "demo audio" (melody + chords + bass + drums at the spec's bpm).
 *
 * Deterministic from DemoAudioSpec.seed (see synthMath.ts). It is synthesized placeholder
 * music for trying the game — NEVER the real recording, and the UI labels it as such.
 */
import type { DemoAudioSpec } from '@firstbeat/shared'
import {
  buildPattern,
  clipPositionMs,
  eventsInWindow,
  semitoneToFrequency,
  stepSeconds,
  type DrumEvent,
  type NoteEvent,
  type Pattern,
  type StartPlan,
} from './synthMath'

const LOOKAHEAD_SEC = 0.15
const TICK_MS = 25
const MASTER_VOLUME = 0.32
const FADE_OUT_SEC = 0.35

export type SynthState = 'idle' | 'scheduled' | 'playing' | 'paused' | 'stopped' | 'ended'

export function createAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext ?? window.webkitAudioContext
  if (!Ctor) return null
  try {
    return new Ctor({ latencyHint: 'interactive' })
  } catch {
    return null
  }
}

export class DemoSynth {
  readonly pattern: Pattern
  private readonly master: GainNode
  private readonly bus: DynamicsCompressorNode
  private readonly noise: AudioBuffer
  private plan: StartPlan | null = null
  private scheduledUntilSec = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly voices = new Set<AudioScheduledSourceNode>()
  private stateValue: SynthState = 'idle'
  /** Where scheduling ends (clip-relative ms): the clip end, or later when playing on. */
  private endMs: number

  constructor(
    private readonly ctx: AudioContext,
    private readonly spec: DemoAudioSpec,
    private readonly clipDurationMs: number,
    destination: AudioNode = ctx.destination,
  ) {
    this.pattern = buildPattern(spec)
    this.bus = ctx.createDynamicsCompressor()
    this.bus.threshold.value = -14
    this.bus.ratio.value = 4
    this.master = ctx.createGain()
    this.master.gain.value = 0
    this.master.connect(this.bus)
    this.bus.connect(destination)
    this.noise = DemoSynth.makeNoise(ctx)
    this.endMs = clipDurationMs
  }

  get state(): SynthState {
    return this.stateValue
  }

  private get clipEndSec(): number {
    return this.endMs / 1000
  }

  /** Clip-relative position now (ms). */
  position(): number {
    if (!this.plan) return 0
    return clipPositionMs(this.ctx.currentTime, this.plan, this.clipDurationMs)
  }

  /**
   * Schedules playback per a StartPlan (see planStart). Replaces any running schedule. `untilMs`
   * (clip-relative) lets the music play on past the clip, e.g. during the reveal (D-024).
   */
  start(plan: StartPlan, untilMs = this.clipDurationMs): void {
    this.endMs = Math.max(this.clipDurationMs, untilMs)
    this.silenceVoices()
    this.clearTimer()
    this.plan = plan
    this.scheduledUntilSec = plan.clipStartSec
    this.stateValue = 'scheduled'
    const g = this.master.gain
    const now = this.ctx.currentTime
    g.cancelScheduledValues(now)
    g.setValueAtTime(0, now)
    g.setValueAtTime(0, Math.max(now, plan.contextStartTime))
    g.linearRampToValueAtTime(MASTER_VOLUME, Math.max(now, plan.contextStartTime) + 0.04)
    const endCtx = this.ctxTimeOf(this.clipEndSec)
    if (endCtx - FADE_OUT_SEC > plan.contextStartTime) {
      g.setValueAtTime(MASTER_VOLUME, endCtx - FADE_OUT_SEC)
      g.linearRampToValueAtTime(0, endCtx)
    }
    this.tick()
    this.timer = setInterval(() => this.tick(), TICK_MS)
  }

  /** Stops sound immediately and returns the clip position (ms) where it paused. */
  pause(): number {
    const pos = this.position()
    this.silence()
    this.stateValue = 'paused'
    return pos
  }

  stop(): void {
    this.silence()
    this.stateValue = 'stopped'
  }

  /** Fades out over `seconds`, then stops (end of a played-on song). */
  fadeOut(seconds: number): void {
    const now = this.ctx.currentTime
    const g = this.master.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(0, now + seconds)
    this.clearTimer()
    this.silenceVoices(now + seconds + 0.05)
    this.plan = null
    this.stateValue = 'stopped'
  }

  dispose(): void {
    this.stop()
    try {
      this.master.disconnect()
      this.bus.disconnect()
    } catch {
      // already disconnected
    }
  }

  private silence(): void {
    this.clearTimer()
    const now = this.ctx.currentTime
    const g = this.master.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(0, now + 0.04)
    this.silenceVoices(now + 0.05)
    this.plan = null
  }

  private clearTimer(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private silenceVoices(at = this.ctx.currentTime): void {
    for (const v of this.voices) {
      try {
        v.stop(at)
      } catch {
        // not started / already stopped
      }
    }
    this.voices.clear()
  }

  private ctxTimeOf(clipSec: number): number {
    const plan = this.plan
    return plan ? plan.contextStartTime + (clipSec - plan.clipStartSec) : 0
  }

  private tick(): void {
    const plan = this.plan
    if (!plan) return
    const now = this.ctx.currentTime
    if (this.stateValue === 'scheduled' && now >= plan.contextStartTime) this.stateValue = 'playing'
    const horizonClip = plan.clipStartSec + (now + LOOKAHEAD_SEC - plan.contextStartTime)
    const to = Math.min(horizonClip, this.clipEndSec)
    if (to > this.scheduledUntilSec) {
      this.scheduleRange(this.scheduledUntilSec, to)
      this.scheduledUntilSec = to
    }
    if (now >= this.ctxTimeOf(this.clipEndSec)) {
      this.clearTimer()
      this.stateValue = 'ended'
    }
  }

  private scheduleRange(fromSec: number, toSec: number): void {
    const { bpm } = this.spec
    const steps = this.pattern.steps
    const step = stepSeconds(bpm)
    for (const { time, event } of eventsInWindow(this.pattern.drums, steps, bpm, fromSec, toSec)) {
      this.drum(event, this.ctxTimeOf(time))
    }
    for (const { time, event } of eventsInWindow(this.pattern.bass, steps, bpm, fromSec, toSec)) {
      this.bassNote(event, this.ctxTimeOf(time), event.lengthSteps * step)
    }
    for (const { time, event } of eventsInWindow(this.pattern.chords, steps, bpm, fromSec, toSec)) {
      this.chordNote(event, this.ctxTimeOf(time), event.lengthSteps * step)
    }
    for (const { time, event } of eventsInWindow(this.pattern.melody, steps, bpm, fromSec, toSec)) {
      this.leadNote(event, this.ctxTimeOf(time), event.lengthSteps * step)
    }
  }

  // ───────────────────────────── instruments ─────────────────────────────

  private track(node: AudioScheduledSourceNode): void {
    this.voices.add(node)
    node.onended = () => this.voices.delete(node)
  }

  private osc(type: OscillatorType, freq: number, t: number, stopAt: number, dest: AudioNode, detune = 0): void {
    const o = this.ctx.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    o.detune.setValueAtTime(detune, t)
    o.connect(dest)
    o.start(t)
    o.stop(stopAt)
    this.track(o)
  }

  private envelope(t: number, peak: number, attack: number, decay: number): GainNode {
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
    return g
  }

  private leadNote(n: NoteEvent, t: number, dur: number): void {
    const f = semitoneToFrequency(n.semitone)
    const v = n.velocity
    switch (this.spec.timbre) {
      case 'pluck': {
        const env = this.envelope(t, 0.32 * v, 0.004, dur + 0.25)
        const lp = this.ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.setValueAtTime(3200, t)
        lp.frequency.exponentialRampToValueAtTime(700, t + dur + 0.2)
        env.connect(lp).connect(this.master)
        this.osc('triangle', f, t, t + dur + 0.3, env)
        this.osc('sawtooth', f, t, t + dur + 0.3, env, 4)
        break
      }
      case 'pad': {
        const env = this.envelope(t, 0.16 * v, 0.05, dur + 0.35)
        const lp = this.ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 1500
        env.connect(lp).connect(this.master)
        this.osc('sawtooth', f, t, t + dur + 0.45, env, -7)
        this.osc('sawtooth', f, t, t + dur + 0.45, env, 7)
        break
      }
      case 'square': {
        const env = this.envelope(t, 0.14 * v, 0.004, dur + 0.08)
        const lp = this.ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 2600
        env.connect(lp).connect(this.master)
        this.osc('square', f, t, t + dur + 0.12, env)
        break
      }
      case 'bell': {
        const env = this.envelope(t, 0.28 * v, 0.003, 0.9)
        env.connect(this.master)
        this.osc('sine', f, t, t + 1, env)
        const partial = this.envelope(t, 0.08 * v, 0.003, 0.45)
        partial.connect(this.master)
        this.osc('sine', f * 2.76, t, t + 0.5, partial)
        break
      }
    }
  }

  private chordNote(n: NoteEvent, t: number, dur: number): void {
    const env = this.ctx.createGain()
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(0.045 * n.velocity, t + 0.08)
    env.gain.setValueAtTime(0.045 * n.velocity, t + Math.max(0.09, dur - 0.15))
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    env.connect(this.master)
    this.osc('triangle', semitoneToFrequency(n.semitone), t, t + dur + 0.05, env)
  }

  private bassNote(n: NoteEvent, t: number, dur: number): void {
    const env = this.envelope(t, 0.38 * n.velocity, 0.006, dur + 0.05)
    const lp = this.ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 520
    env.connect(lp).connect(this.master)
    const f = semitoneToFrequency(n.semitone)
    this.osc('triangle', f, t, t + dur + 0.1, env)
    this.osc('sine', f / 2, t, t + dur + 0.1, env)
  }

  private drum(d: DrumEvent, t: number): void {
    const ctx = this.ctx
    if (d.kind === 'kick') {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.frequency.setValueAtTime(150, t)
      o.frequency.exponentialRampToValueAtTime(42, t + 0.12)
      g.gain.setValueAtTime(0.9 * d.velocity, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32)
      o.connect(g).connect(this.master)
      o.start(t)
      o.stop(t + 0.34)
      this.track(o)
      return
    }
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    const filter = ctx.createBiquadFilter()
    const g = ctx.createGain()
    if (d.kind === 'snare') {
      filter.type = 'highpass'
      filter.frequency.value = 1200
      g.gain.setValueAtTime(0.32 * d.velocity, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18)
      const body = this.envelope(t, 0.18 * d.velocity, 0.002, 0.1)
      body.connect(this.master)
      this.osc('triangle', 190, t, t + 0.12, body)
    } else {
      filter.type = 'highpass'
      filter.frequency.value = 7500
      g.gain.setValueAtTime(0.12 * d.velocity, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05)
    }
    src.connect(filter).connect(g).connect(this.master)
    src.start(t)
    src.stop(t + 0.2)
    this.track(src)
  }

  private static makeNoise(ctx: AudioContext): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * 0.5)
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    // Deterministic noise (no Math.random needed for audio texture).
    let x = 0x2545f491
    for (let i = 0; i < len; i++) {
      x ^= x << 13
      x ^= x >>> 17
      x ^= x << 5
      data[i] = ((x >>> 0) / 4294967295) * 2 - 1
    }
    return buffer
  }
}

/** A short two-note chime to confirm the audio unlock was successful. */
export function playUnlockChime(ctx: AudioContext): void {
  const t = ctx.currentTime + 0.02
  ;[0, 7].forEach((semi, i) => {
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.type = 'sine'
    o.frequency.value = semitoneToFrequency(semi + 3)
    g.gain.setValueAtTime(0.0001, t + i * 0.12)
    g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.12 + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.4)
    o.connect(g).connect(ctx.destination)
    o.start(t + i * 0.12)
    o.stop(t + i * 0.12 + 0.45)
  })
}
