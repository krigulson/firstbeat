import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { BACKGROUND_TRACKS } from '../src/lib/background-music'
import { BGM_LEVELS, useBgmStore } from '../src/stores/bgm'

class FakeAudio {
  static instances: FakeAudio[] = []
  static blocked = false
  src = ''
  volume = 0
  preload = ''
  paused = true
  private listeners = new Map<string, () => void>()
  constructor() {
    FakeAudio.instances.push(this)
  }
  addEventListener(name: string, fn: () => void) {
    this.listeners.set(name, fn)
  }
  emit(name: string) {
    this.listeners.get(name)?.()
  }
  play = vi.fn(async () => {
    if (FakeAudio.blocked) throw new Error('NotAllowedError')
    this.paused = false
  })
  pause = vi.fn(() => {
    this.paused = true
  })
}

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

describe('background music (D-024)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    FakeAudio.instances = []
    FakeAudio.blocked = false
    vi.useFakeTimers()
    vi.stubGlobal('Audio', FakeAudio)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('plays a bundled track between rounds on the TV, fading in to the level', async () => {
    const bgm = useBgmStore()
    bgm.init('tv')
    expect(bgm.level).toBe(2)
    bgm.setWanted(true)
    await flush()
    const audio = FakeAudio.instances[0]!
    expect(BACKGROUND_TRACKS.map((t) => t.src)).toContain(audio.src)
    expect(audio.paused).toBe(false)
    vi.advanceTimersByTime(2_000)
    expect(audio.volume).toBeCloseTo(BGM_LEVELS[2])
  })

  it('fades out and pauses (keeping the position) when the clip is coming', async () => {
    const bgm = useBgmStore()
    bgm.init('tv')
    bgm.setWanted(true)
    await flush()
    vi.advanceTimersByTime(2_000)
    bgm.setWanted(false)
    vi.advanceTimersByTime(500)
    const audio = FakeAudio.instances[0]!
    expect(audio.paused).toBe(false) // still fading
    vi.advanceTimersByTime(1_000)
    expect(audio.volume).toBe(0)
    expect(audio.paused).toBe(true)
    const src = audio.src
    bgm.setWanted(true)
    await flush()
    expect(audio.src).toBe(src) // same track continues
    expect(audio.paused).toBe(false)
  })

  it('moves on to the next track when one ends', async () => {
    const bgm = useBgmStore()
    bgm.init('tv')
    bgm.setWanted(true)
    await flush()
    const audio = FakeAudio.instances[0]!
    const first = audio.src
    audio.emit('ended')
    await flush()
    if (BACKGROUND_TRACKS.length > 1) expect(audio.src).not.toBe(first)
    expect(audio.play).toHaveBeenCalledTimes(2)
  })

  it('is off on phones by default; the level cycles and is remembered', async () => {
    const bgm = useBgmStore()
    bgm.init('phone')
    expect(bgm.level).toBe(0)
    bgm.setWanted(true)
    await flush()
    expect(FakeAudio.instances).toHaveLength(0)
    bgm.cycleLevel()
    await flush()
    expect(bgm.level).toBe(1)
    expect(FakeAudio.instances[0]!.paused).toBe(false)
    bgm.init('phone')
    expect(bgm.level).toBe(1)
    bgm.setLevel(0)
    vi.advanceTimersByTime(1_000)
    expect(FakeAudio.instances[0]!.paused).toBe(true)
  })

  it('asks for an unlock while the browser blocks autoplay, and starts on the first tap', async () => {
    FakeAudio.blocked = true
    const bgm = useBgmStore()
    bgm.init('tv')
    bgm.setWanted(true)
    await flush()
    expect(bgm.needsUnlock).toBe(true)
    FakeAudio.blocked = false
    document.dispatchEvent(new Event('pointerdown'))
    await flush()
    expect(bgm.needsUnlock).toBe(false)
    expect(bgm.playing).toBe(true)
  })
})
