/**
 * Background music on THIS device (D-024): license-free tracks played between rounds (lobby, DJ
 * selection, preparing the song, final results) and faded out before the clip. On by default on the
 * TV screen (medium), off on phones; the level is remembered per device kind. Pauses keep the
 * position, so the same track continues after the round.
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { BACKGROUND_TRACKS } from '@/lib/background-music'

export type BgmDevice = 'tv' | 'phone'

/** Volume per level: off, quiet, medium, loud. */
export const BGM_LEVELS = [0, 0.18, 0.35, 0.6] as const
export type BgmLevel = 0 | 1 | 2 | 3

const DEFAULT_LEVEL: Record<BgmDevice, BgmLevel> = { tv: 2, phone: 0 }
const FADE_IN_MS = 1_500
const FADE_OUT_MS = 900
const FADE_STEP_MS = 50
const STORAGE_KEY = (device: BgmDevice) => `fb.bgm.${device}`

function load(device: BgmDevice): BgmLevel | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY(device))
    if (raw == null) return null
    const v = Number(raw)
    return v === 0 || v === 1 || v === 2 || v === 3 ? v : null
  } catch {
    return null
  }
}

function save(device: BgmDevice, level: BgmLevel): void {
  try {
    localStorage.setItem(STORAGE_KEY(device), String(level))
  } catch {
    // private mode: not remembered
  }
}

/** Fisher–Yates with Math.random (UI only; the game engine never uses this). */
function shuffled(count: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j]!, order[i]!]
  }
  return order
}

export const useBgmStore = defineStore('bgm', () => {
  const device = ref<BgmDevice>('phone')
  const level = ref<BgmLevel>(0)
  /** The game is in a phase that wants background music. */
  const wanted = ref(false)
  /** Music is wanted but the browser still blocks audio (no gesture yet). */
  const needsUnlock = ref(false)
  const playing = ref(false)

  let audio: HTMLAudioElement | null = null
  let order: number[] = []
  let position = 0
  let fadeTimer: ReturnType<typeof setInterval> | null = null
  let gestureBound = false

  const targetVolume = () => BGM_LEVELS[level.value]
  const shouldPlay = () => wanted.value && level.value > 0 && BACKGROUND_TRACKS.length > 0

  function element(): HTMLAudioElement | null {
    if (audio) return audio
    if (typeof Audio === 'undefined') return null
    audio = new Audio()
    audio.preload = 'auto'
    audio.volume = 0
    audio.addEventListener('ended', () => {
      nextTrack()
      if (shouldPlay()) void start()
    })
    loadTrack()
    return audio
  }

  function loadTrack(): void {
    if (!audio) return
    if (order.length === 0) order = shuffled(BACKGROUND_TRACKS.length)
    const track = BACKGROUND_TRACKS[order[position % order.length]!]
    if (track) audio.src = track.src
  }

  function nextTrack(): void {
    position++
    if (position >= order.length) {
      order = shuffled(BACKGROUND_TRACKS.length)
      position = 0
    }
    loadTrack()
  }

  function fadeTo(target: number, ms: number, then?: () => void): void {
    const a = audio
    if (!a) return
    if (fadeTimer) clearInterval(fadeTimer)
    const from = a.volume
    const steps = Math.max(1, Math.round(ms / FADE_STEP_MS))
    let step = 0
    fadeTimer = setInterval(() => {
      step++
      a.volume = Math.min(1, Math.max(0, from + ((target - from) * step) / steps))
      if (step >= steps) {
        if (fadeTimer) clearInterval(fadeTimer)
        fadeTimer = null
        then?.()
      }
    }, FADE_STEP_MS)
  }

  async function start(): Promise<void> {
    const a = element()
    if (!a) return
    try {
      await a.play()
      needsUnlock.value = false
      playing.value = true
      if (!shouldPlay()) return stop()
      fadeTo(targetVolume(), FADE_IN_MS)
    } catch {
      // Autoplay blocked until the user taps/clicks somewhere.
      needsUnlock.value = shouldPlay()
      playing.value = false
    }
  }

  function stop(): void {
    const a = audio
    if (!a || !playing.value) return
    fadeTo(0, FADE_OUT_MS, () => {
      if (!shouldPlay()) {
        a.pause()
        playing.value = false
      }
    })
  }

  function update(): void {
    if (shouldPlay()) {
      if (playing.value) fadeTo(targetVolume(), FADE_IN_MS)
      else void start()
    } else {
      needsUnlock.value = false
      stop()
    }
  }

  function onGesture(): void {
    if (shouldPlay() && !playing.value) void start()
  }

  /** Call once per screen (TV view / room view). */
  function init(kind: BgmDevice): void {
    device.value = kind
    level.value = load(kind) ?? DEFAULT_LEVEL[kind]
    if (!gestureBound && typeof document !== 'undefined') {
      document.addEventListener('pointerdown', onGesture, { passive: true })
      document.addEventListener('keydown', onGesture)
      gestureBound = true
    }
    update()
  }

  function setWanted(value: boolean): void {
    if (wanted.value === value) return
    wanted.value = value
    update()
  }

  function setLevel(value: BgmLevel): void {
    level.value = value
    save(device.value, value)
    update()
  }

  /** TV button: quiet → medium → loud → off → quiet … */
  function cycleLevel(): void {
    setLevel(((level.value + 1) % BGM_LEVELS.length) as BgmLevel)
  }

  /** Leaving the room: silence at once. */
  function dispose(): void {
    wanted.value = false
    if (fadeTimer) clearInterval(fadeTimer)
    fadeTimer = null
    audio?.pause()
    playing.value = false
    needsUnlock.value = false
  }

  return { device, level, wanted, needsUnlock, playing, init, setWanted, setLevel, cycleLevel, dispose, start }
})
