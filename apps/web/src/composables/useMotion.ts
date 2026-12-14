import { computed } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'

/** True when the user asked the OS for reduced motion (animations collapse to fades). */
export function useReducedMotion() {
  const pref = usePreferredReducedMotion()
  return computed(() => pref.value === 'reduce')
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}
