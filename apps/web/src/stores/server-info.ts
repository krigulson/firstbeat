import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/lib/api'

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/i

/** True when this page is opened as localhost / 127.0.0.1 (useless as a link for other devices). */
export function isLoopbackHost(hostname: string = typeof location === 'undefined' ? '' : location.hostname): boolean {
  return LOOPBACK.test(hostname)
}

/**
 * How other devices reach this server. When the host opened the game as localhost on the server
 * computer, join links and QR codes use the server's home-network address instead.
 */
export const useServerInfoStore = defineStore('server-info', () => {
  const lanOrigins = ref<string[]>([])
  let loaded: Promise<void> | null = null

  function load(): Promise<void> {
    loaded ??= api
      .serverInfo()
      .then((res) => {
        lanOrigins.value = res.lanOrigins
      })
      .catch(() => {
        loaded = null
      })
    return loaded
  }

  /** Origin for links other devices open (join link, QR code, TV address). */
  const shareOrigin = computed(() => {
    const here = typeof location === 'undefined' ? '' : location.origin
    return isLoopbackHost() && lanOrigins.value[0] ? lanOrigins.value[0] : here
  })

  return { lanOrigins, load, shareOrigin }
})
