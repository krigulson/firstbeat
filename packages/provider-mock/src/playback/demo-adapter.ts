/**
 * Demo playback: the playback device synthesizes placeholder audio in the browser from an opaque
 * DemoAudioSpec. It is NEVER the real recording and must never be presented as such.
 */
import { pickRandom, randomInt } from '@firstbeat/shared'
import type { ClipWindow, ClientPlaybackSource, DemoAudioSpec, Rng, Track } from '@firstbeat/shared'
import type { ClientPlaybackAdapter, PlaybackCapabilities } from '@firstbeat/music-provider'

const SCALES: readonly DemoAudioSpec['scale'][] = [
  'major',
  'minor',
  'dorian',
  'mixolydian',
  'pentatonic',
]
const TIMBRES: readonly DemoAudioSpec['timbre'][] = ['pluck', 'pad', 'square', 'bell']

export const DEMO_BPM_RANGE = { min: 80, max: 140 } as const
/** Key root between C4 (−9) and B4 (+2) relative to A4. */
export const DEMO_ROOT_SEMITONE_RANGE = { min: -9, max: 2 } as const

export const DEMO_PLAYBACK_CAPABILITIES: Readonly<PlaybackCapabilities> = Object.freeze({
  mode: 'demo',
  execution: 'client_device',
  isRealAudio: false,
  startAtPosition: true,
  pauseResume: true,
  seek: true,
  requiresUserAuth: false,
  requiresPremium: false,
}) as Readonly<PlaybackCapabilities>

export interface DemoPlaybackAdapterOptions {
  /**
   * Uniform random source in [0, 1). Defaults to Web Crypto randomness; inject a seeded source only
   * in tests.
   */
  random?: Rng
}

/**
 * Builds a demo adapter. Every `buildSource()` call returns a spec built from FRESH randomness: it
 * is independent of the track (and of the clip), so a playback controller that is also a guessing
 * player cannot recognise a song by its demo tune across rounds, games or rooms. Callers that need
 * the same music for repeated prepares of one round (e.g. after a reconnect) cache the returned
 * source themselves — the server's PlaybackCoordinator does this per (game, round, track).
 */
export function createDemoPlaybackAdapter(
  options: DemoPlaybackAdapterOptions = {},
): ClientPlaybackAdapter {
  const random = options.random ?? cryptoRandom
  return {
    capabilities: { ...DEMO_PLAYBACK_CAPABILITIES },
    buildSource(_track: Track, _clip: ClipWindow): ClientPlaybackSource {
      return { kind: 'demo', spec: createDemoSpec(random) }
    },
  }
}

/** Default instance (crypto randomness). */
export const demoPlaybackAdapter: ClientPlaybackAdapter = createDemoPlaybackAdapter()

/** A demo synth spec drawn from `random` (uniform in [0, 1)). Carries no track information. */
export function createDemoSpec(random: Rng): DemoAudioSpec {
  const rng: Rng = () => {
    const n = random()
    if (!(n >= 0 && n < 1)) throw new RangeError('random source must return numbers in [0, 1)')
    return n
  }
  return {
    seed: Math.floor(rng() * 0x1_0000_0000) >>> 0,
    bpm: randomInt(rng, DEMO_BPM_RANGE.min, DEMO_BPM_RANGE.max),
    rootSemitone: randomInt(rng, DEMO_ROOT_SEMITONE_RANGE.min, DEMO_ROOT_SEMITONE_RANGE.max),
    scale: pickRandom(rng, SCALES) ?? 'major',
    timbre: pickRandom(rng, TIMBRES) ?? 'pluck',
  }
}

interface RandomValuesSource {
  getRandomValues(array: Uint32Array): Uint32Array
}

/** Uniform [0, 1) from Web Crypto (Node 22 and every supported browser provide it). */
function cryptoRandom(): number {
  const webCrypto = (globalThis as { crypto?: RandomValuesSource }).crypto
  if (!webCrypto) throw new Error('Web Crypto is required for demo playback specs')
  return webCrypto.getRandomValues(new Uint32Array(1))[0]! / 0x1_0000_0000
}
