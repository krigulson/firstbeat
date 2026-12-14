import type { ClipWindow } from '@firstbeat/shared'
import { createSeededRng } from '@firstbeat/shared'
import { describe, expect, it } from 'vitest'
import {
  BUILTIN_TRACKS,
  DEMO_BPM_RANGE,
  DEMO_ROOT_SEMITONE_RANGE,
  createCustomTrack,
  createDemoPlaybackAdapter,
  createDemoSpec,
  demoPlaybackAdapter,
  manualPlaybackAdapter,
} from '../src'

const clip: ClipWindow = { startMs: 42_000, durationMs: 10_000, strategy: 'random_window' }
const track = BUILTIN_TRACKS.find((t) => t.title === 'Bohemian Rhapsody')!
const other = BUILTIN_TRACKS.find((t) => t.id !== track.id)!

describe('demoPlaybackAdapter', () => {
  it('declares synthesized, non-real audio on the client device', () => {
    expect(demoPlaybackAdapter.capabilities).toMatchObject({
      mode: 'demo',
      execution: 'client_device',
      isRealAudio: false,
      requiresUserAuth: false,
      requiresPremium: false,
    })
  })

  it('derives the spec from randomness only, never from the track or the clip', () => {
    // Same random stream → same spec, whatever the track: the spec cannot identify a song.
    const a = createDemoPlaybackAdapter({ random: createSeededRng(7) }).buildSource(track, clip)
    const b = createDemoPlaybackAdapter({ random: createSeededRng(7) }).buildSource(other, { ...clip, startMs: 0 })
    expect(a).toEqual(b)
    expect(a.kind).toBe('demo')
  })

  it('gives the same song a different tune every time it is prepared (no fingerprinting across rooms/games)', () => {
    const specs = new Set(
      Array.from({ length: 20 }, () => {
        const s = demoPlaybackAdapter.buildSource(track, clip)
        return JSON.stringify(s)
      }),
    )
    expect(specs.size).toBe(20)
  })

  it('produces specs within the documented ranges', () => {
    const rng = createSeededRng(1)
    for (let i = 0; i < 500; i++) {
      const spec = createDemoSpec(rng)
      expect(Object.keys(spec).sort()).toEqual(['bpm', 'rootSemitone', 'scale', 'seed', 'timbre'])
      expect(Number.isInteger(spec.seed) && spec.seed >= 0 && spec.seed < 2 ** 32).toBe(true)
      expect(spec.bpm).toBeGreaterThanOrEqual(DEMO_BPM_RANGE.min)
      expect(spec.bpm).toBeLessThanOrEqual(DEMO_BPM_RANGE.max)
      expect(spec.rootSemitone).toBeGreaterThanOrEqual(DEMO_ROOT_SEMITONE_RANGE.min)
      expect(spec.rootSemitone).toBeLessThanOrEqual(DEMO_ROOT_SEMITONE_RANGE.max)
      expect(['major', 'minor', 'dorian', 'mixolydian', 'pentatonic']).toContain(spec.scale)
      expect(['pluck', 'pad', 'square', 'bell']).toContain(spec.timbre)
    }
  })

  it('carries no title, artist, year or id information', () => {
    const enumStrings = new Set([
      'demo',
      'major',
      'minor',
      'dorian',
      'mixolydian',
      'pentatonic',
      'pluck',
      'pad',
      'square',
      'bell',
    ])
    for (const t of BUILTIN_TRACKS) {
      const source = demoPlaybackAdapter.buildSource(t, clip)
      // Only numbers and fixed enum strings: no free text can leak.
      const strings: string[] = []
      JSON.stringify(source, (_key, value: unknown) => {
        if (typeof value === 'string') strings.push(value)
        return value
      })
      for (const s of strings) expect(enumStrings).toContain(s)
    }
  })

  it('rejects a random source outside [0, 1)', () => {
    expect(() => createDemoSpec(() => 1)).toThrow(RangeError)
  })
})

describe('manualPlaybackAdapter', () => {
  it('declares real audio played by a human operator', () => {
    expect(manualPlaybackAdapter.capabilities).toMatchObject({
      mode: 'manual',
      execution: 'human_operator',
      isRealAudio: true,
      requiresUserAuth: false,
      requiresPremium: false,
    })
  })

  it('builds a cue sheet for the DJ', () => {
    expect(manualPlaybackAdapter.buildSource(track, clip)).toEqual({
      kind: 'manual',
      cue: { title: 'Bohemian Rhapsody', artists: ['Queen'], startMs: 42_000 },
    })
  })

  it('copies the artists array', () => {
    const source = manualPlaybackAdapter.buildSource(track, clip)
    if (source.kind !== 'manual') throw new Error('expected manual source')
    source.cue.artists.push('Mallory')
    expect(track.artists).toEqual(['Queen'])
  })
})

describe('createCustomTrack', () => {
  it('builds a custom track from DJ input', () => {
    const t = createCustomTrack(
      { title: '  Laul   Põhjamaast ', artist: 'Ivo Linna', year: 1990 },
      () => 'abc123',
    )
    expect(t).toEqual({
      id: 'custom:abc123',
      provider: 'custom',
      providerTrackId: 'abc123',
      title: 'Laul Põhjamaast',
      titleAliases: [],
      artists: ['Ivo Linna'],
      artistAliases: [],
      originalYear: 1990,
      yearSource: 'user_entered',
      yearReliability: 'approximate',
      durationMs: null,
      artworkUrl: null,
      tags: { genres: [], regions: [], themes: [] },
      version: 'unknown',
      attribution: null,
    })
  })

  it('marks the year unsupported when none is given', () => {
    const t = createCustomTrack({ title: 'Song', artist: 'Artist', year: null }, () => 'x')
    expect(t.originalYear).toBeNull()
    expect(t.yearReliability).toBe('unsupported')
  })

  it('rejects empty fields, fractional years and empty ids', () => {
    expect(() => createCustomTrack({ title: '   ', artist: 'A', year: null }, () => 'x')).toThrow(
      RangeError,
    )
    expect(() => createCustomTrack({ title: 'T', artist: '', year: null }, () => 'x')).toThrow(
      RangeError,
    )
    expect(() => createCustomTrack({ title: 'T', artist: 'A', year: 1999.5 }, () => 'x')).toThrow(
      RangeError,
    )
    expect(() => createCustomTrack({ title: 'T', artist: 'A', year: null }, () => '')).toThrow()
  })
})
