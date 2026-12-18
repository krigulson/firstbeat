import type {
  AuthProvider,
  CatalogCapabilities,
  CatalogProvider,
  ClientPlaybackAdapter,
  PlaybackCapabilities,
  ServerPlaybackProvider,
} from '@firstbeat/music-provider'
import type { Track } from '@firstbeat/shared'
import { hashString, matchesCategories } from '@firstbeat/shared'
import { buildProviderInfo } from '../../src/providers/provider-info'
import {
  SPOTIFY_CATALOG_FILTERS,
  disabledSpotifyGate,
  type ProviderRegistry,
  type SpotifyGate,
} from '../../src/providers/provider-registry'

export function makeTrack(n: number, overrides: Partial<Track> = {}): Track {
  return {
    id: `builtin:ptid${n}xq`,
    provider: 'builtin',
    providerTrackId: `ptid${n}xq`,
    title: `Zyxtitle Number${n}`,
    titleAliases: [],
    artists: [`Qwartist Person${n}`],
    artistAliases: [],
    originalYear: 1980 + (n % 40),
    yearSource: 'curated',
    yearReliability: 'reliable',
    durationMs: 200_000,
    artworkUrl: null,
    tags: { genres: ['pop'], regions: [], themes: [] },
    version: 'original',
    attribution: null,
    ...overrides,
  }
}

export const FAKE_TRACKS: Track[] = Array.from({ length: 30 }, (_, i) => makeTrack(i + 1))

const catalogCaps: CatalogCapabilities = {
  search: true,
  suggestions: true,
  playlists: false,
  artwork: false,
  filters: { decade: 'reliable', genre: 'reliable', region: 'reliable', theme: 'reliable' },
  originalReleaseYear: 'reliable',
  durations: true,
}

export interface FakeCatalog extends CatalogProvider {
  failSuggest: boolean
  suggestCalls: number
}

export function createFakeCatalog(tracks: Track[] = FAKE_TRACKS): FakeCatalog {
  const catalog: FakeCatalog = {
    source: 'builtin',
    displayName: 'Fake catalog',
    failSuggest: false,
    suggestCalls: 0,
    capabilities: () => catalogCaps,
    availability: async () => ({ available: true }),
    categorySupport: () => ({ supported: true, reliability: 'reliable', estimatedTrackCount: tracks.length }),
    async suggest(req) {
      catalog.suggestCalls++
      if (catalog.failSuggest) throw new Error('catalog down')
      const exclude = new Set(req.excludeTrackIds)
      return tracks.filter((t) => !exclude.has(t.id) && matchesCategories(t, req.categoryIds)).slice(0, req.limit)
    },
    async search(req) {
      const q = req.query.toLowerCase()
      const exclude = new Set(req.excludeTrackIds)
      return tracks
        .filter((t) => !exclude.has(t.id))
        .filter((t) => t.title.toLowerCase().includes(q) || t.artists.some((a) => a.toLowerCase().includes(q)))
        .slice(0, req.limit)
    },
    async getTrack(id) {
      return tracks.find((t) => t.id === id) ?? null
    },
  }
  return catalog
}

const demoCaps: PlaybackCapabilities = {
  mode: 'demo',
  execution: 'client_device',
  isRealAudio: false,
  startAtPosition: true,
  pauseResume: true,
  seek: true,
  requiresUserAuth: false,
  requiresPremium: false,
}

export const fakeDemoAdapter: ClientPlaybackAdapter = {
  capabilities: demoCaps,
  buildSource: (track) => {
    const seed = hashString(`demo:${track.id}`)
    return { kind: 'demo', spec: { seed, bpm: 90 + (seed % 60), rootSemitone: (seed % 24) - 12, scale: 'minor', timbre: 'pluck' } }
  },
}

export const fakeManualAdapter: ClientPlaybackAdapter = {
  capabilities: { ...demoCaps, mode: 'manual', execution: 'human_operator', isRealAudio: true },
  buildSource: (track, clip) => ({
    kind: 'manual',
    cue: { title: track.title, artists: [...track.artists], startMs: clip.startMs },
  }),
}

export function createFakeProviders(options: { catalog?: CatalogProvider; spotify?: SpotifyGate } = {}): ProviderRegistry {
  const catalog = options.catalog ?? createFakeCatalog()
  const spotify = options.spotify ?? disabledSpotifyGate('Spotify gameplay is disabled (policy).')
  return {
    builtinCatalog: catalog,
    demoAdapter: fakeDemoAdapter,
    manualAdapter: fakeManualAdapter,
    createCustomTrack: (input, newId) => {
      const id = newId()
      return makeTrack(0, {
        id: `custom:${id}`,
        provider: 'custom',
        providerTrackId: id,
        title: input.title,
        artists: [input.artist],
        originalYear: input.year,
        yearSource: input.year == null ? 'unknown' : 'user_entered',
        durationMs: null,
      })
    },
    spotify,
    catalogFor: () => catalog,
    providerInfo: () => buildProviderInfo({ builtinCatalog: catalog, spotify, builtinTrackCount: null }),
  }
}

/** An "enabled" Spotify gate with in-memory fakes, for exercising the gated routes. */
export function createFakeEnabledSpotifyGate(
  options: { playback?: ServerPlaybackProvider; playlistTracks?: Record<string, Track[]>; createdPlaylists?: Array<{ name: string; titles: string[] }> } = {},
): SpotifyGate & { connected: Set<string> } {
  const connected = new Set<string>()
  const picked = new Map<string, string>()
  const pendingStates = new Map<string, string>()
  const auth: AuthProvider = {
    provider: 'spotify',
    isConfigured: () => true,
    startAuthorization: async (sessionKey) => {
      const state = `state-${pendingStates.size + 1}`
      pendingStates.set(state, sessionKey)
      return { authorizeUrl: `https://accounts.spotify.com/authorize?state=${state}`, state }
    },
    completeAuthorization: async ({ state }) => {
      const sessionKey = pendingStates.get(state)
      if (!sessionKey) throw new Error('unknown state')
      pendingStates.delete(state)
      connected.add(sessionKey)
      return { sessionKey }
    },
    isConnected: async (sessionKey) => connected.has(sessionKey),
    disconnect: async (sessionKey) => {
      connected.delete(sessionKey)
    },
  }
  const sessionKeyForRoom = (roomId: string) => `room:${roomId}`
  const playback: ServerPlaybackProvider | null = options.playback ?? null
  return {
    connected,
    gameplayEnabled: true,
    configured: true,
    policyNote: 'test policy note',
    availability: { available: true },
    catalogFilters: SPOTIFY_CATALOG_FILTERS,
    auth,
    connectOrigin: null,
    sessionKeyForRoom,
    accountKey: () => 'account',
    isRoomConnected: async (roomId) => connected.has(sessionKeyForRoom(roomId)) || connected.has('account'),
    isAccountConnected: async () => connected.has('account'),
    catalogForRoom: () => null,
    playbackProviderForRoom: () => playback,
    playbackDevice: async (roomId) =>
      connected.has('account') || (roomId && connected.has(sessionKeyForRoom(roomId))) ? { status: 'ok', name: picked.get(roomId ?? 'account') === 'dev-tv' ? 'LG TV' : 'Test Speaker', type: 'Speaker' } : { status: 'not_authorized' },
    listDevices: async (roomId) => {
      if (!connected.has(sessionKeyForRoom(roomId)) && !connected.has('account')) return { status: 'not_authorized' }
      const chosen = picked.get(roomId) ?? 'dev-speaker'
      return {
        status: 'ok',
        picked: picked.has(roomId),
        devices: [
          { id: 'dev-speaker', name: 'Test Speaker', type: 'Speaker', isActive: true, isRestricted: false, chosen: chosen === 'dev-speaker' },
          { id: 'dev-tv', name: 'LG TV', type: 'TV', isActive: false, isRestricted: false, chosen: chosen === 'dev-tv' },
        ],
      }
    },
    isPlayable: async (_roomId, track) => !track.title.includes('NOT-ON-SPOTIFY'),
    canReadPlaylists: async () => connected.has('account'),
    listPlaylists: async () =>
      connected.has('account')
        ? {
            status: 'ok',
            playlists: [
              { id: 'A'.repeat(22), name: 'Minu eesti 90ndad', trackCount: 3, readable: true, imageUrl: null },
              { id: 'B'.repeat(22), name: 'Spotify: Eesti hitid', trackCount: 50, readable: false, imageUrl: null },
            ],
          }
        : { status: 'not_authorized' },
    playlistTracks: async (ids) => ids.flatMap((id) => options.playlistTracks?.[id] ?? []),
    createGamePlaylist: async (name, _description, songs) => {
      if (!connected.has('account')) return { status: 'not_authorized' }
      options.createdPlaylists?.push({ name, titles: songs.map((s) => s.title) })
      return { status: 'ok', url: 'https://open.spotify.com/playlist/' + 'P'.repeat(22), added: songs.length, skipped: 0 }
    },
    selectDevice: (roomId, deviceId) => {
      if (deviceId) picked.set(roomId, deviceId)
      else picked.delete(roomId)
    },
  }
}
