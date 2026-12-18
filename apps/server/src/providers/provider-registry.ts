import type {
  AuthProvider,
  CatalogCapabilities,
  CatalogProvider,
  ClientPlaybackAdapter,
  CustomTrackFactory,
  ProviderAvailability,
  ServerPlaybackProvider,
} from '@firstbeat/music-provider'
import type {
  CatalogSource,
  ProviderInfo,
  SpotifyDeviceInfo,
  SpotifyDevicesResponse,
  SpotifyPlaylistsResponse,
  GamePlaylistResponse,
  Track,
  TrackFact,
} from '@firstbeat/shared'

/**
 * Spotify integration boundary. Everything Spotify-specific lives in
 * `@firstbeat/provider-spotify`; the server only sees this gate.
 */
export interface SpotifyGate {
  /** SPOTIFY_GAMEPLAY_ENABLED=true AND credentials configured. */
  readonly gameplayEnabled: boolean
  readonly configured: boolean
  readonly policyNote: string
  /** Provider-level availability (policy first, then configuration). */
  readonly availability: ProviderAvailability
  /** How reliably the Spotify catalog can apply category filters. */
  readonly catalogFilters: CatalogCapabilities['filters']
  /** OAuth (PKCE) provider; null when gameplay is disabled. */
  readonly auth: AuthProvider | null
  /**
   * Origin of SPOTIFY_REDIRECT_URI. The OAuth flow must start on this origin so the state cookie
   * reaches the callback; null when unknown (then the request's own origin is used).
   */
  readonly connectOrigin: string | null
  /** OAuth session key for a room (the server's Spotify account drives every room). */
  sessionKeyForRoom(roomId: string): string
  /** Session key of the server's Spotify account (connected before or outside any room). */
  accountKey(): string
  isRoomConnected(roomId: string): Promise<boolean>
  /** The server's Spotify account is connected (needed for Spotify rooms, also at creation). */
  isAccountConnected(): Promise<boolean>
  catalogForRoom(roomId: string): CatalogProvider | null
  playbackProviderForRoom(roomId: string): ServerPlaybackProvider | null
  /** Spotify Connect device the room's playback would use right now (null: no room yet). */
  playbackDevice(roomId: string | null): Promise<SpotifyDeviceInfo>
  /** All of the connected account's Spotify Connect devices. */
  listDevices(roomId: string): Promise<SpotifyDevicesResponse>
  /** The host's pick for the room (null = automatic: the active device). */
  selectDevice(roomId: string, deviceId: string | null): void
  /** The connection has permission to read the account's own playlists. */
  canReadPlaylists(): Promise<boolean>
  /** The account's own playlists (host's song source picker). */
  listPlaylists(): Promise<SpotifyPlaylistsResponse>
  /** Songs of the given (own) playlists, cached for a few minutes. */
  playlistTracks(playlistIds: readonly string[]): Promise<Track[]>
  /** Saves songs as a new PRIVATE playlist on the account (needs playlist-modify-private). */
  createGamePlaylist(name: string, description: string, songs: readonly Track[]): Promise<GamePlaylistResponse>
  /** Can this (built-in / custom) track be played on Spotify for the room? (Auto DJ checks first.) */
  isPlayable(roomId: string, track: Track): Promise<boolean>
  /** Drops per-room Spotify state when the room closes. */
  forgetRoom?(roomId: string): void
}

/** Original release year of a song from a public reference database (MusicBrainz). */
export interface OriginalYearLookup {
  originalYear(title: string, artists: readonly string[]): Promise<number | null>
}

/** A short fact about a song (or its artist) for the reveal (Wikipedia). */
export interface TrackFactLookup {
  factFor(title: string, artists: readonly string[]): Promise<TrackFact | null>
}

export interface ProviderRegistry {
  readonly builtinCatalog: CatalogProvider
  readonly demoAdapter: ClientPlaybackAdapter
  readonly manualAdapter: ClientPlaybackAdapter
  readonly createCustomTrack: CustomTrackFactory
  readonly spotify: SpotifyGate
  /** Null/absent when disabled (MUSICBRAINZ_ENABLED=false) or in tests. */
  readonly originalYears?: OriginalYearLookup | null
  /** Null/absent when disabled (FACTS_ENABLED=false) or in tests. */
  readonly facts?: TrackFactLookup | null
  /** Catalog for a room's configured source; falls back to the built-in catalog. */
  catalogFor(roomId: string, source: CatalogSource): CatalogProvider
  /** Drops per-room provider state (e.g. a room's Spotify catalog) when the room closes. */
  forgetRoom?(roomId: string): void
  providerInfo(): Promise<ProviderInfo>
}

/** Spotify catalog filter reliability (mirrors SPOTIFY_CATALOG_CAPABILITIES). */
export const SPOTIFY_CATALOG_FILTERS: CatalogCapabilities['filters'] = {
  decade: 'approximate',
  genre: 'unsupported',
  region: 'unsupported',
  theme: 'unsupported',
}

/** A disabled Spotify gate (gameplay not enabled by policy, or not configured). */
export function disabledSpotifyGate(
  policyNote: string,
  configured = false,
  availability: ProviderAvailability = { available: false, reason: 'policy_restricted' },
): SpotifyGate {
  return {
    gameplayEnabled: false,
    configured,
    policyNote,
    availability,
    catalogFilters: SPOTIFY_CATALOG_FILTERS,
    auth: null,
    connectOrigin: null,
    sessionKeyForRoom: (roomId) => `room:${roomId}`,
    accountKey: () => 'account',
    isRoomConnected: async () => false,
    isAccountConnected: async () => false,
    catalogForRoom: () => null,
    playbackProviderForRoom: () => null,
    playbackDevice: async () => ({ status: 'not_authorized' }),
    listDevices: async () => ({ status: 'not_authorized' }),
    selectDevice: () => {},
    isPlayable: async () => false,
    canReadPlaylists: async () => false,
    listPlaylists: async () => ({ status: 'not_authorized' }),
    playlistTracks: async () => [],
    createGamePlaylist: async () => ({ status: 'not_authorized' }),
  }
}
