import type { ClipWindow } from '@firstbeat/shared'
import { describe, expect, it } from 'vitest'
import {
  BUILTIN_TRACKS,
  DEMO_BPM_RANGE,
  DEMO_ROOT_SEMITONE_RANGE,
  createCustomTrack,
  createDemoPlaybackAdapter,
  demoPlaybackAdapter,
  manualPlaybackAdapter,
} from '../src'

const clip: ClipWindow = { startMs: 42_000, durationMs: 10_000, strategy: 'random_window' }
const track = BUILTIN_TRACKS.find((t) => t.title === 'Bohemian Rhapsody')!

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

  it('builds a deterministic opaque spec for a given salt', () => {
    const adapter = createDemoPlaybackAdapter({ salt: 'test-salt' })
    const a = adapter.buildSource(track, clip)
    const b = adapter.buildSource(track, { ...clip, startMs: 0 })
    expect(a).toEqual(b)
    expect(a.kind).toBe('demo')
  })

  it('produces specs within the documented ranges', () => {
    const adapter = createDemoPlaybackAdapter({ salt: 'ranges' })
    for (const t of BUILTIN_TRACKS) {
      const source = adapter.buildSource(t, clip)
      if (source.kind !== 'demo') throw new Error('expected demo source')
      const { spec } = source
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
    const adapter = createDemoPlaybackAdapter({ salt: 'privacy' })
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
      const source = adapter.buildSource(t, clip)
      // Only numbers and fixed enum strings: no free text can leak.
      const strings: string[] = []
      JSON.stringify(source, (_key, value: unknown) => {
        if (typeof value === 'string') strings.push(value)
        return value
      })
      for (const s of strings) expect(enumStrings).toContain(s)
      if (source.kind !== 'demo') throw new Error('expected demo source')
      expect(Object.values(source.spec)).not.toContain(t.originalYear)
    }
  })

  it('depends on the salt so seeds cannot be precomputed from public ids', () => {
    const a = createDemoPlaybackAdapter({ salt: 'one' }).buildSource(track, clip)
    const b = createDemoPlaybackAdapter({ salt: 'two' }).buildSource(track, clip)
    expect(a).not.toEqual(b)
  })

  it('gives different tracks different tunes', () => {
    const adapter = createDemoPlaybackAdapter({ salt: 'spread' })
    const seeds = new Set(
      BUILTIN_TRACKS.map((t) => {
        const s = adapter.buildSource(t, clip)
        return s.kind === 'demo' ? s.spec.seed : -1
      }),
    )
    expect(seeds.size).toBe(BUILTIN_TRACKS.length)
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
