/**
 * Game sound effects on THIS device (D-024). On by default on the TV screen, off on phones (one device
 * in the room is enough; the host can switch it on when there is no TV). Remembered per device kind.
 * Browsers only allow audio after a user gesture: the first tap/click anywhere unlocks it, and the TV
 * shows a button while it is still locked.
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { createAudioContext } from '@/playback/demoSynth'
import { playSfx, type SfxName } from '@/playback/sfx'

export type SfxDevice = 'tv' | 'phone'

const STORAGE_KEY = (device: SfxDevice) => `fb.sfx.${device}`
const VOLUME = 0.55

function load(device: SfxDevice): boolean | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY(device))
    return v === '1' ? true : v === '0' ? false : null
  } catch {
    return null
  }
}

function save(device: SfxDevice, enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY(device), enabled ? '1' : '0')
  } catch {
    // private mode: not remembered
  }
}

export const useSfxStore = defineStore('sfx', () => {
  const device = ref<SfxDevice>('phone')
  const enabled = ref(false)
  /** Sound is wanted but the browser still blocks audio (no gesture yet). */
  const needsUnlock = ref(false)
  let ctx: AudioContext | null = null
  let out: GainNode | null = null
  let gestureBound = false

  function ensure(): AudioContext | null {
    if (!ctx) {
      ctx = createAudioContext()
      if (!ctx) return null
      out = ctx.createGain()
      out.gain.value = VOLUME
      out.connect(ctx.destination)
    }
    return ctx
  }

  async function unlock(): Promise<boolean> {
    const c = ensure()
    if (!c) return false
    try {
      if (c.state !== 'running') await c.resume()
    } catch {
      // checked below
    }
    needsUnlock.value = enabled.value && c.state !== 'running'
    return c.state === 'running'
  }

  function onGesture(): void {
    if (enabled.value && (!ctx || ctx.state !== 'running')) void unlock()
  }

  /** Call once per screen (TV view / room view). */
  function init(kind: SfxDevice): void {
    device.value = kind
    enabled.value = load(kind) ?? kind === 'tv'
    const c = enabled.value ? ensure() : null
    needsUnlock.value = enabled.value && (!c || c.state !== 'running')
    if (!gestureBound && typeof document !== 'undefined') {
      document.addEventListener('pointerdown', onGesture, { passive: true })
      document.addEventListener('keydown', onGesture)
      gestureBound = true
    }
  }

  async function setEnabled(value: boolean): Promise<void> {
    enabled.value = value
    save(device.value, value)
    if (value) {
      if (await unlock()) play('lock')
    } else {
      needsUnlock.value = false
    }
  }

  function play(name: SfxName, delayMs = 0): void {
    if (!enabled.value) return
    const c = ctx
    if (!c || !out || c.state !== 'running') {
      needsUnlock.value = true
      return
    }
    playSfx(c, out, name, c.currentTime + 0.01 + Math.max(0, delayMs) / 1000)
  }

  return { device, enabled, needsUnlock, init, unlock, setEnabled, play }
})
