import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { GamePlaylistResponse, SpotifyDevicesResponse, SpotifyLinkResponse, SpotifyPlaylistsResponse, SpotifyStatusResponse } from '@firstbeat/shared'
import { api } from '@/lib/api'
import { useRoomStore } from './room'
import { useSessionsStore } from './sessions'

const POLL_INTERVAL_MS = 3_000

/**
 * Spotify connection of the current room (only used when the server has Spotify gameplay enabled).
 * The host connects their Spotify account; the server then remote-controls a Spotify Connect device.
 */
export const useSpotifyStore = defineStore('spotify', () => {
  const status = ref<SpotifyStatusResponse | null>(null)
  const link = ref<SpotifyLinkResponse | null>(null)
  /**
   * popup  – the sign-in runs in a popup on this computer (closes itself when done)
   * local  – this is the server computer but the popup was blocked: show a clickable link
   * remote – another device (phone): show the short address to open on the server computer
   */
  const linkMode = ref<'popup' | 'local' | 'remote'>('remote')
  const loading = ref(false)
  /** The account's Spotify Connect devices (host's device picker). */
  const devices = ref<SpotifyDevicesResponse | null>(null)
  const devicesLoading = ref(false)
  /** The account's own playlists (song source picker). */
  const playlists = ref<SpotifyPlaylistsResponse | null>(null)
  const playlistsLoading = ref(false)
  const error = ref<string | null>(null)
  let timer: ReturnType<typeof setInterval> | null = null
  /** Called once when a pending link turns into a connection. */
  let onConnected: (() => void) | null = null

  const connected = computed(() => status.value?.connected === true)

  function token(): string | null {
    const room = useRoomStore()
    if (!room.code) return null
    return useSessionsStore().get(room.code, 'player')?.token ?? null
  }

  async function refresh(): Promise<void> {
    // No room session (create screen): the server's Spotify account itself.
    const t = token() ?? undefined
    try {
      const wasConnected = connected.value
      status.value = await api.spotifyStatus(t)
      error.value = null
      if (status.value.connected && !wasConnected && link.value) {
        link.value = null
        stopPolling()
        const cb = onConnected
        onConnected = null
        cb?.()
      }
      if (link.value && link.value.expiresAt <= (useRoomStore().code ? useRoomStore().serverNow() : Date.now())) {
        link.value = null
        stopPolling()
      }
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
    }
  }

  function startPolling(): void {
    stopPolling()
    timer = setInterval(() => void refresh(), POLL_INTERVAL_MS)
  }

  function stopPolling(): void {
    if (timer) clearInterval(timer)
    timer = null
  }

  /**
   * Gets a one-time sign-in link and starts it the most direct way:
   *  - 'popup':    this browser runs on the server computer → sign in in a popup that closes itself
   *  - 'redirect': no popup, but this page has the redirect URI's origin → sign in here, come back
   *  - 'show':     another device → show the short address to open on the server computer
   * Must be called from a click: the popup is opened synchronously, before the request.
   */
  async function beginConnect(whenConnected: () => void): Promise<'redirect' | 'popup' | 'show' | 'failed'> {
    const t = token() ?? undefined
    const popup = status.value?.sameDevice
      ? window.open('', 'firstbeat-spotify', 'popup=yes,width=520,height=760')
      : null
    loading.value = true
    try {
      const res = await api.spotifyLink(t)
      if (popup && !popup.closed) {
        popup.location.href = res.url
        link.value = res
        onConnected = whenConnected
        linkMode.value = 'popup'
        startPolling()
        return 'popup'
      }
      if (new URL(res.url, window.location.href).origin === window.location.origin) {
        window.location.assign(res.url)
        return 'redirect'
      }
      link.value = res
      onConnected = whenConnected
      linkMode.value = res.sameDevice ? 'local' : 'remote'
      startPolling()
      return 'show'
    } catch (e) {
      popup?.close()
      error.value = e instanceof Error ? e.message : String(e)
      return 'failed'
    } finally {
      loading.value = false
    }
  }

  function cancelLink(): void {
    link.value = null
    onConnected = null
    stopPolling()
  }

  async function disconnect(): Promise<void> {
    const t = token() ?? undefined
    loading.value = true
    try {
      await api.spotifyDisconnect(t)
    } finally {
      loading.value = false
      await refresh()
    }
  }

  async function loadDevices(): Promise<void> {
    const t = token()
    if (!t) return
    devicesLoading.value = true
    try {
      devices.value = await api.spotifyDevices(t)
    } catch {
      devices.value = { status: 'error' }
    } finally {
      devicesLoading.value = false
    }
  }

  async function loadPlaylists(): Promise<void> {
    playlistsLoading.value = true
    try {
      playlists.value = await api.spotifyPlaylists(token() ?? undefined)
    } catch {
      playlists.value = { status: 'error' }
    } finally {
      playlistsLoading.value = false
    }
  }

  /** Where the room's music plays (null = automatic: the account's active device). */
  async function selectDevice(deviceId: string | null): Promise<void> {
    const t = token()
    if (!t) return
    await api.spotifySelectDevice(t, deviceId)
    await Promise.all([loadDevices(), refresh()])
  }

  /** Host, after the game: save its songs as a private playlist on the Spotify account. */
  const gamePlaylist = ref<GamePlaylistResponse | null>(null)
  const gamePlaylistSaving = ref(false)
  async function saveGamePlaylist(): Promise<void> {
    const t = token()
    if (!t) return
    gamePlaylistSaving.value = true
    try {
      gamePlaylist.value = await api.saveGamePlaylist(t)
    } catch {
      gamePlaylist.value = { status: 'error' }
    } finally {
      gamePlaylistSaving.value = false
    }
  }

  function reset(): void {
    cancelLink()
    status.value = null
    error.value = null
    devices.value = null
  }

  return {
    status,
    link,
    linkMode,
    loading,
    error,
    connected,
    devices,
    devicesLoading,
    playlists,
    playlistsLoading,
    loadPlaylists,
    refresh,
    beginConnect,
    cancelLink,
    disconnect,
    reset,
    stopPolling,
    loadDevices,
    selectDevice,
    gamePlaylist,
    gamePlaylistSaving,
    saveGamePlaylist,
  }
})
