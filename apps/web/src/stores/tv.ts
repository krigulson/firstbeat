import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { TvDeviceInfo, TvOpenResponse } from '@firstbeat/shared'
import { api } from '@/lib/api'
import { useRoomStore } from './room'
import { useSessionsStore } from './sessions'

/** "Show on TV" (host only): LG webOS TVs the server found on the home network. */
export const useTvStore = defineStore('tv', () => {
  const enabled = ref(false)
  const devices = ref<TvDeviceInfo[]>([])
  const searching = ref(false)
  const openingId = ref<string | null>(null)
  let loadedFor: string | null = null

  function token(): string | null {
    const room = useRoomStore()
    return room.code ? (useSessionsStore().get(room.code, 'player')?.token ?? null) : null
  }

  async function load(refresh = false): Promise<void> {
    const t = token()
    const room = useRoomStore()
    if (!t || (!refresh && loadedFor === room.code)) return
    loadedFor = room.code
    searching.value = true
    try {
      const res = await api.tvDevices(t, refresh)
      enabled.value = res.enabled
      devices.value = res.devices
    } catch {
      enabled.value = false
    } finally {
      searching.value = false
    }
  }

  async function add(host: string): Promise<boolean> {
    const t = token()
    if (!t) return false
    try {
      const { device } = await api.tvAdd(t, host.trim())
      if (!devices.value.some((d) => d.id === device.id)) devices.value = [...devices.value, device]
      return true
    } catch {
      return false
    }
  }

  async function open(id: string): Promise<TvOpenResponse['result']> {
    const t = token()
    if (!t) return 'failed'
    openingId.value = id
    try {
      const res = await api.tvOpen(t, id)
      if (res.result === 'opened') devices.value = devices.value.map((d) => (d.id === id ? { ...d, paired: true } : d))
      return res.result
    } catch {
      return 'failed'
    } finally {
      openingId.value = null
    }
  }

  return { enabled, devices, searching, openingId, load, add, open }
})
