import { onBeforeUnmount, onMounted, ref } from 'vue'

/** Fullscreen API wrapper for TV mode (a TV window on an AirPlay/extended display, a TV browser). */
export function useFullscreen() {
  const supported = typeof document !== 'undefined' && document.fullscreenEnabled === true
  const active = ref(typeof document !== 'undefined' && document.fullscreenElement != null)
  const sync = () => {
    active.value = document.fullscreenElement != null
  }
  onMounted(() => document.addEventListener('fullscreenchange', sync))
  onBeforeUnmount(() => document.removeEventListener('fullscreenchange', sync))

  async function toggle(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      // Refused (e.g. no user gesture): nothing to do.
    }
  }

  return { supported, active, toggle }
}
