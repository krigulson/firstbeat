import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { SFX_NAMES, playSfx } from '../src/playback/sfx'
import { useSfxStore } from '../src/stores/sfx'

/** Minimal AudioContext stand-in: records which nodes were started. */
class FakeContext {
  state: 'suspended' | 'running' = 'suspended'
  currentTime = 1
  sampleRate = 8_000
  destination = {}
  started = 0
  resume = vi.fn(async () => {
    this.state = 'running'
  })
  private param() {
    return { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }
  }
  private node() {
    return { connect: (n: unknown) => n }
  }
  createGain() {
    return { ...this.node(), gain: this.param() }
  }
  createOscillator() {
    return { ...this.node(), type: 'sine', frequency: this.param(), start: () => this.started++, stop: vi.fn() }
  }
  createBiquadFilter() {
    return { ...this.node(), type: 'bandpass', Q: this.param(), frequency: this.param() }
  }
  createBuffer(_c: number, length: number) {
    return { getChannelData: () => new Float32Array(length) }
  }
  createBufferSource() {
    return { ...this.node(), buffer: null, start: () => this.started++, stop: vi.fn() }
  }
}

describe('sound effects (D-024)', () => {
  let created: FakeContext[]
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    created = []
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          const c = new FakeContext()
          created.push(c)
          return c
        }
      },
    )
  })

  it('every effect schedules sound', () => {
    for (const name of SFX_NAMES) {
      const c = new FakeContext()
      playSfx(c as unknown as BaseAudioContext, {} as AudioNode, name)
      expect(c.started, name).toBeGreaterThan(0)
    }
  })

  it('is on by default on the TV and off on phones, and remembers the choice per device', async () => {
    const sfx = useSfxStore()
    sfx.init('phone')
    expect(sfx.enabled).toBe(false)
    sfx.init('tv')
    expect(sfx.enabled).toBe(true)
    await sfx.setEnabled(false)
    sfx.init('phone')
    expect(sfx.enabled).toBe(false)
    sfx.init('tv')
    expect(sfx.enabled).toBe(false)
  })

  it('asks for an unlock until a gesture resumes audio, then plays', async () => {
    const sfx = useSfxStore()
    sfx.init('tv')
    expect(sfx.needsUnlock).toBe(true)
    sfx.play('buzz')
    expect(created[0]!.started).toBe(0)
    document.dispatchEvent(new Event('pointerdown'))
    await Promise.resolve()
    await Promise.resolve()
    expect(sfx.needsUnlock).toBe(false)
    sfx.play('buzz')
    expect(created[0]!.started).toBeGreaterThan(0)
  })

  it('stays silent when switched off', async () => {
    const sfx = useSfxStore()
    sfx.init('tv')
    await sfx.unlock()
    await sfx.setEnabled(false)
    const before = created[0]!.started
    sfx.play('correct')
    expect(created[0]!.started).toBe(before)
  })
})
