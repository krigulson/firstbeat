import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { SpotifyLinkResponse, SpotifyStatusResponse } from '@firstbeat/shared'
import en from '../src/i18n/locales/en.json'
import et from '../src/i18n/locales/et.json'

const apiMock = vi.hoisted(() => ({
  spotifyStatus: vi.fn<(token: string) => Promise<SpotifyStatusResponse>>(),
  spotifyLink: vi.fn<(token: string) => Promise<SpotifyLinkResponse>>(),
  spotifyDisconnect: vi.fn<(token: string) => Promise<{ ok: true }>>(),
}))
vi.mock('../src/lib/api', () => ({ api: apiMock, serverOrigin: () => '' }))

const { useSpotifyStore } = await import('../src/stores/spotify')
const { useRoomStore } = await import('../src/stores/room')
const { useSessionsStore } = await import('../src/stores/sessions')

const status = (connected: boolean, sameDevice = false): SpotifyStatusResponse => ({
  configured: true,
  gameplayEnabled: true,
  connected,
  device: connected ? { status: 'ok', name: 'MacBook', type: 'Computer' } : null,
  sameDevice,
  canReadPlaylists: connected,
})
const linkRes = (sameDevice = false): SpotifyLinkResponse => ({
  url: 'http://127.0.0.1:3001/api/sp/K7F8QX2M',
  code: 'K7F8QX2M',
  expiresAt: Date.now() + 600_000,
  sameDevice,
})

describe('spotify store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    for (const fn of Object.values(apiMock)) fn.mockReset()
    useSessionsStore().save({ roomId: 'r1', code: 'ABCDE', role: 'player', participantId: 'p1', token: 'tok' })
    useRoomStore().code = 'ABCDE'
  })
  afterEach(() => {
    useSpotifyStore().reset()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows a link for another computer and fires the callback once the room is connected', async () => {
    apiMock.spotifyLink.mockResolvedValue(linkRes())
    apiMock.spotifyStatus.mockResolvedValueOnce(status(false)).mockResolvedValue(status(true))
    const spotify = useSpotifyStore()
    const onConnected = vi.fn()

    expect(await spotify.beginConnect(onConnected)).toBe('show')
    expect(apiMock.spotifyLink).toHaveBeenCalledWith('tok')
    expect(spotify.link?.code).toBe('K7F8QX2M')
    expect(spotify.linkMode).toBe('remote')

    await vi.advanceTimersByTimeAsync(3_000)
    expect(onConnected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(onConnected).toHaveBeenCalledTimes(1)
    expect(spotify.connected).toBe(true)
    expect(spotify.link).toBeNull()
    // Polling stopped.
    const calls = apiMock.spotifyStatus.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(apiMock.spotifyStatus.mock.calls.length).toBe(calls)
  })

  it('signs in through a popup when this browser runs on the server computer', async () => {
    const popup = { closed: false, location: { href: '' }, close: vi.fn() }
    const open = vi.fn(() => popup)
    vi.stubGlobal('open', open)
    apiMock.spotifyStatus.mockResolvedValue(status(false, true))
    apiMock.spotifyLink.mockResolvedValue(linkRes(true))
    const spotify = useSpotifyStore()
    await spotify.refresh()
    expect(await spotify.beginConnect(() => {})).toBe('popup')
    // Opened synchronously (inside the click), before the link request resolved.
    expect(open).toHaveBeenCalledWith('', 'firstbeat-spotify', expect.stringContaining('popup'))
    expect(popup.location.href).toBe('http://127.0.0.1:3001/api/sp/K7F8QX2M')
    expect(spotify.linkMode).toBe('popup')
  })

  it('shows a clickable link when the popup was blocked on the server computer', async () => {
    vi.stubGlobal('open', vi.fn(() => null))
    apiMock.spotifyStatus.mockResolvedValue(status(false, true))
    apiMock.spotifyLink.mockResolvedValue(linkRes(true))
    const spotify = useSpotifyStore()
    await spotify.refresh()
    expect(await spotify.beginConnect(() => {})).toBe('show')
    expect(spotify.linkMode).toBe('local')
  })

  it('navigates directly when this browser can finish the sign-in itself', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, href: 'http://127.0.0.1:3001/room/ABCDE', origin: 'http://127.0.0.1:3001', assign })
    apiMock.spotifyLink.mockResolvedValue(linkRes())
    expect(await useSpotifyStore().beginConnect(() => {})).toBe('redirect')
    expect(assign).toHaveBeenCalledWith('http://127.0.0.1:3001/api/sp/K7F8QX2M')
    expect(useSpotifyStore().link).toBeNull()
  })
})

describe('spotify strings', () => {
  it('cover every device status and playback error the UI can show', () => {
    for (const locale of [et, en]) {
      for (const s of ['no_device', 'not_authorized', 'premium_required', 'rate_limited', 'error'] as const) {
        expect(locale.spotify.deviceProblems[s], s).toBeTruthy()
      }
      for (const code of Object.keys(et.spotify.playbackErrors)) {
        expect(locale.spotify.playbackErrors[code as keyof typeof et.spotify.playbackErrors], code).toBeTruthy()
      }
      for (const r of ['connected', 'error', 'expired'] as const) {
        expect(locale.spotify.result[`${r}Title`]).toBeTruthy()
        expect(locale.spotify.result[`${r}Body`]).toBeTruthy()
      }
    }
  })
})
