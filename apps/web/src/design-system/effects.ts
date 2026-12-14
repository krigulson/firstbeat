import confetti from 'canvas-confetti'
import { prefersReducedMotion } from '@/composables/useMotion'

const BRAND_COLORS = ['#7B5CFF', '#FF4FDB', '#00E5FF', '#22C55E', '#FFB020', '#F5F3FF']

/** Celebration burst. Disabled entirely under prefers-reduced-motion. */
export function celebrate(kind: 'burst' | 'winner' = 'burst'): void {
  if (prefersReducedMotion() || typeof window === 'undefined') return
  const base = { colors: BRAND_COLORS, disableForReducedMotion: true, zIndex: 2000 }
  if (kind === 'burst') {
    void confetti({ ...base, particleCount: 90, spread: 75, startVelocity: 42, origin: { y: 0.35 } })
    return
  }
  const end = Date.now() + 1400
  const frame = () => {
    void confetti({ ...base, particleCount: 5, angle: 60, spread: 60, origin: { x: 0, y: 0.6 } })
    void confetti({ ...base, particleCount: 5, angle: 120, spread: 60, origin: { x: 1, y: 0.6 } })
    if (Date.now() < end) requestAnimationFrame(frame)
  }
  frame()
  void confetti({ ...base, particleCount: 140, spread: 100, startVelocity: 48, origin: { y: 0.3 } })
}

/** Optional haptics (Android Chrome); silently ignored where unsupported. */
export function haptic(pattern: number | readonly number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(typeof pattern === 'number' ? pattern : [...pattern])
    }
  } catch {
    // ignore
  }
}

export const HAPTICS = {
  tap: 12,
  buzz: 35,
  win: [40, 40, 80],
  lose: [20, 60, 20],
  correct: [30, 30, 30],
  wrong: 120,
} as const
