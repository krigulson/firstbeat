/**
 * Game sound effects, synthesized with Web Audio (no audio files, nothing to license) — D-024.
 * Every effect is short and schedules its own nodes on `dest`; nodes stop themselves.
 */

export const SFX_NAMES = ['tick', 'go', 'buzz', 'correct', 'wrong', 'steal', 'reveal', 'lock', 'dj', 'fanfare', 'voteYes', 'voteNo', 'streak'] as const
export type SfxName = (typeof SFX_NAMES)[number]

interface ToneSpec {
  type: OscillatorType
  freq: number
  /** Glide to this frequency over the tone. */
  freqEnd?: number
  start: number
  dur: number
  gain: number
  attack?: number
}

function tone(ctx: BaseAudioContext, dest: AudioNode, s: ToneSpec): void {
  const o = ctx.createOscillator()
  const g = ctx.createGain()
  o.type = s.type
  o.frequency.setValueAtTime(s.freq, s.start)
  if (s.freqEnd) o.frequency.exponentialRampToValueAtTime(s.freqEnd, s.start + s.dur)
  const attack = s.attack ?? 0.008
  g.gain.setValueAtTime(0.0001, s.start)
  g.gain.exponentialRampToValueAtTime(s.gain, s.start + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, s.start + s.dur)
  o.connect(g).connect(dest)
  o.start(s.start)
  o.stop(s.start + s.dur + 0.02)
}

function noise(ctx: BaseAudioContext, dest: AudioNode, start: number, dur: number, gain: number, from: number, to: number): void {
  const length = Math.max(1, Math.floor(ctx.sampleRate * dur))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
  const src = ctx.createBufferSource()
  src.buffer = buffer
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.Q.value = 1.2
  filter.frequency.setValueAtTime(from, start)
  filter.frequency.exponentialRampToValueAtTime(to, start + dur)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, start)
  g.gain.exponentialRampToValueAtTime(gain, start + dur * 0.3)
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  src.connect(filter).connect(g).connect(dest)
  src.start(start)
  src.stop(start + dur + 0.02)
}

/** Equal-tempered frequency of a MIDI note. */
const note = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

const EFFECTS: Record<SfxName, (ctx: BaseAudioContext, dest: AudioNode, t: number) => void> = {
  // Countdown 3-2-1 and the start.
  tick: (c, d, t) => tone(c, d, { type: 'sine', freq: 1046, start: t, dur: 0.09, gain: 0.35 }),
  go: (c, d, t) => {
    tone(c, d, { type: 'sine', freq: 1568, start: t, dur: 0.22, gain: 0.35 })
    tone(c, d, { type: 'triangle', freq: 2093, start: t, dur: 0.18, gain: 0.15 })
  },
  // Someone buzzed: a punchy zap.
  buzz: (c, d, t) => {
    tone(c, d, { type: 'square', freq: 880, freqEnd: 330, start: t, dur: 0.18, gain: 0.34, attack: 0.004 })
    tone(c, d, { type: 'sawtooth', freq: 220, freqEnd: 140, start: t, dur: 0.26, gain: 0.2 })
    noise(c, d, t, 0.1, 0.35, 3000, 1200)
  },
  // Right answer: rising major arpeggio with a sparkle.
  correct: (c, d, t) => {
    ;[72, 76, 79, 84].forEach((m, i) => tone(c, d, { type: 'triangle', freq: note(m), start: t + i * 0.075, dur: 0.32, gain: 0.28 }))
    tone(c, d, { type: 'sine', freq: note(96), start: t + 0.3, dur: 0.35, gain: 0.08 })
  },
  // Wrong answer: two falling "wah" notes.
  wrong: (c, d, t) => {
    tone(c, d, { type: 'triangle', freq: note(55), freqEnd: note(53), start: t, dur: 0.22, gain: 0.32 })
    tone(c, d, { type: 'triangle', freq: note(51), freqEnd: note(46), start: t + 0.22, dur: 0.4, gain: 0.32 })
  },
  // Steal window opens: two quick blips.
  steal: (c, d, t) => {
    tone(c, d, { type: 'square', freq: 660, start: t, dur: 0.08, gain: 0.26 })
    tone(c, d, { type: 'square', freq: 990, start: t + 0.1, dur: 0.1, gain: 0.26 })
  },
  // The answer is revealed: a whoosh into a bright chord.
  reveal: (c, d, t) => {
    noise(c, d, t, 0.55, 0.3, 300, 5000)
    ;[67, 71, 74, 79].forEach((m) => tone(c, d, { type: 'triangle', freq: note(m), start: t + 0.45, dur: 0.9, gain: 0.12, attack: 0.03 }))
  },
  // The DJ locked in a song.
  lock: (c, d, t) => {
    tone(c, d, { type: 'sine', freq: 1318, start: t, dur: 0.12, gain: 0.25 })
    tone(c, d, { type: 'sine', freq: 1760, start: t + 0.06, dur: 0.2, gain: 0.18 })
  },
  // A new DJ is announced.
  dj: (c, d, t) => {
    noise(c, d, t, 0.45, 0.6, 600, 3500)
    tone(c, d, { type: 'triangle', freq: note(72), freqEnd: note(84), start: t + 0.05, dur: 0.35, gain: 0.18 })
  },
  // Game over: a short fanfare.
  fanfare: (c, d, t) => {
    const seq: Array<[number, number, number]> = [
      [67, 0, 0.14],
      [67, 0.15, 0.14],
      [67, 0.3, 0.14],
      [72, 0.45, 0.6],
    ]
    for (const [m, at, dur] of seq) {
      tone(c, d, { type: 'sawtooth', freq: note(m), start: t + at, dur, gain: 0.12 })
      tone(c, d, { type: 'triangle', freq: note(m + 12), start: t + at, dur, gain: 0.1 })
    }
    ;[60, 64, 67, 72].forEach((m) => tone(c, d, { type: 'triangle', freq: note(m), start: t + 0.45, dur: 1.2, gain: 0.1, attack: 0.05 }))
  },
  voteYes: (c, d, t) => {
    tone(c, d, { type: 'triangle', freq: note(76), start: t, dur: 0.15, gain: 0.25 })
    tone(c, d, { type: 'triangle', freq: note(81), start: t + 0.1, dur: 0.3, gain: 0.25 })
  },
  voteNo: (c, d, t) => tone(c, d, { type: 'triangle', freq: note(57), freqEnd: note(52), start: t, dur: 0.35, gain: 0.28 }),
  // 🔥 streak: a fast rising run.
  streak: (c, d, t) => {
    ;[67, 71, 74, 79, 83, 86].forEach((m, i) => tone(c, d, { type: 'square', freq: note(m), start: t + i * 0.045, dur: 0.12, gain: 0.12 }))
    noise(c, d, t, 0.3, 0.25, 1500, 6000)
  },
}

/** Plays `name` at context time `at` (default: now). */
export function playSfx(ctx: BaseAudioContext, dest: AudioNode, name: SfxName, at = ctx.currentTime + 0.01): void {
  EFFECTS[name](ctx, dest, at)
}
