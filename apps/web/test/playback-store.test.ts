import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { PlaybackReport } from '@firstbeat/shared'
import { usePlaybackStore } from '../src/stores/playback'
import { useRoomStore } from '../src/stores/room'

function spyReports() {
  const room = useRoomStore()
  const reports: PlaybackReport[] = []
  vi.spyOn(room.actions, 'reportPlayback').mockImplementation(async (r: PlaybackReport) => {
    reports.push(r)
    return { ok: true, data: undefined }
  })
  return { room, reports }
}

/** Just enough of the Web Audio API for DemoSynth construction. */
class FakeParam {
  value = 0
  setValueAtTime() {}
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
  cancelScheduledValues() {}
}
class FakeNode {
  gain = new FakeParam()
  threshold = new FakeParam()
  ratio = new FakeParam()
  connect<T>(n: T): T {
    return n
  }
  disconnect() {}
}
class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  state: 'suspended' | 'running' = 'suspended'
  currentTime = 0
  sampleRate = 8000
  destination = new FakeNode()
  constructor() {
    FakeAudioContext.instances.push(this)
  }
  createGain() {
    return new FakeNode()
  }
  createDynamicsCompressor() {
    return new FakeNode()
  }
  createBuffer(_c: number, len: number) {
    return { getChannelData: () => new Float32Array(len) }
  }
  async resume() {
    this.state = 'running'
  }
}

describe('playback store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    FakeAudioContext.instances = []
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('manual mode: shows the cue, reports ready only after the DJ confirms', async () => {
    const { reports } = spyReports()
    const pb = usePlaybackStore()
    pb.handle({
      commandId: 'c1',
      roundNumber: 2,
      action: 'prepare',
      source: { kind: 'manual', cue: { title: 'Halo', artists: ['Beyoncé'], startMs: 61_000 } },
      clip: { startMs: 61_000, durationMs: 15_000 },
    })
    expect(pb.manualPrompt).toBe('cue')
    expect(pb.manualCue?.title).toBe('Halo')
    expect(reports).toHaveLength(0)
    await pb.confirmManualReady()
    expect(reports).toEqual([{ commandId: 'c1', roundNumber: 2, status: 'ready' }])
    expect(pb.manualPrompt).toBe('ready')
  })

  it('manual mode: PLAY NOW at the server time, auto-reports playing; pause/stop prompts', async () => {
    vi.useFakeTimers()
    const { room, reports } = spyReports()
    room.clockOffset = 0
    const pb = usePlaybackStore()
    pb.handle({
      commandId: 'c1',
      roundNumber: 2,
      action: 'prepare',
      source: { kind: 'manual', cue: { title: 'Halo', artists: ['Beyoncé'], startMs: 0 } },
      clip: { startMs: 0, durationMs: 15_000 },
    })
    pb.handle({ commandId: 'c2', roundNumber: 2, action: 'play', atServerTime: Date.now() + 3_000, fromClipMs: 0 })
    expect(pb.manualPrompt).toBe('countdown')
    await vi.advanceTimersByTimeAsync(3_001)
    expect(pb.manualPrompt).toBe('play')
    expect(reports.at(-1)).toEqual({ commandId: 'c2', roundNumber: 2, status: 'playing', positionMs: 0 })
    pb.handle({ commandId: 'c3', roundNumber: 2, action: 'pause' })
    expect(pb.manualPrompt).toBe('pause')
    pb.handle({ commandId: 'c4', roundNumber: 2, action: 'stop' })
    expect(pb.manualPrompt).toBe('stop')
    await vi.runAllTimersAsync()
    expect(reports.map((r) => r.status)).toEqual(['playing', 'paused', 'stopped'])
  })

  it('demo mode: reports audio_context_failed when Web Audio is unavailable', async () => {
    const { reports } = spyReports()
    vi.stubGlobal('AudioContext', undefined)
    const pb = usePlaybackStore()
    pb.handle({
      commandId: 'd1',
      roundNumber: 1,
      action: 'prepare',
      source: { kind: 'demo', spec: { seed: 1, bpm: 110, rootSemitone: 0, scale: 'major', timbre: 'bell' } },
      clip: { startMs: 0, durationMs: 10_000 },
    })
    await Promise.resolve()
    expect(reports[0]).toMatchObject({ status: 'error', errorCode: 'audio_context_failed' })
  })

  it('demo mode: autoplay blocked → error report, then ready after the user taps "enable sound"', async () => {
    const { reports } = spyReports()
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const pb = usePlaybackStore()
    pb.handle({
      commandId: 'd1',
      roundNumber: 1,
      action: 'prepare',
      source: { kind: 'demo', spec: { seed: 1, bpm: 110, rootSemitone: 0, scale: 'major', timbre: 'bell' } },
      clip: { startMs: 0, durationMs: 10_000 },
    })
    await Promise.resolve()
    expect(reports[0]).toMatchObject({ commandId: 'd1', status: 'error', errorCode: 'autoplay_blocked' })
    expect(pb.needsUnlock).toBe(true)
    const ok = await pb.unlockAudio(false)
    expect(ok).toBe(true)
    expect(pb.needsUnlock).toBe(false)
    expect(reports[1]).toEqual({ commandId: 'd1', roundNumber: 1, status: 'ready' })
  })
})
