/**
 * Demo playback: the playback device synthesizes placeholder audio in the browser from an opaque
 * DemoAudioSpec. It is NEVER the real recording and must never be presented as such.
 */
import { createSeededRng, hashString, pickRandom, randomInt } from '@firstbeat/shared'
import type { ClipWindow, ClientPlaybackSource, DemoAudioSpec, Track } from '@firstbeat/shared'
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
   * Secret mixed into the per-track hash. The seed must not be a public function of the track id:
   * the built-in catalog is open source, so an unsalted hash could be reversed by hashing every
   * known id. Defaults to a random per-process salt; pass a fixed value only in tests.
   */
  salt?: string
}

/**
 * Builds a demo adapter. The spec is derived deterministically from hash(salt, track id), so the
 * same track sounds the same within one salt, but carries no title/artist/year/id information.
 */
export function createDemoPlaybackAdapter(
  options: DemoPlaybackAdapterOptions = {},
): ClientPlaybackAdapter {
  const salt = options.salt ?? randomSalt()
  return {
    capabilities: { ...DEMO_PLAYBACK_CAPABILITIES },
    buildSource(track: Track, _clip: ClipWindow): ClientPlaybackSource {
      return { kind: 'demo', spec: deriveDemoSpec(salt, track.id) }
    },
  }
}

/** Default instance with a random per-process salt. */
export const demoPlaybackAdapter: ClientPlaybackAdapter = createDemoPlaybackAdapter()

export function deriveDemoSpec(salt: string, trackId: string): DemoAudioSpec {
  const rng = createSeededRng(hashString(`firstbeat-demo:v1\u0000${salt}\u0000${trackId}`))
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

function randomSalt(): string {
  const webCrypto = (globalThis as { crypto?: RandomValuesSource }).crypto
  if (webCrypto) {
    return Array.from(webCrypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('')
  }
  // Node 22 and every supported browser expose Web Crypto; this fallback only keeps exotic
  // runtimes working (the salt protects a game answer, not a secret credential).
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
}
