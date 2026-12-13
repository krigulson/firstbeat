import type {
  AuthProvider,
  CatalogCapabilities,
  CatalogProvider,
  ClientPlaybackAdapter,
  CustomTrackFactory,
  ProviderAvailability,
  ServerPlaybackProvider,
} from '@firstbeat/music-provider'
import type { CatalogSource, ProviderInfo } from '@firstbeat/shared'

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
  /** OAuth session key for a room (the host's Spotify connection drives the room). */
  sessionKeyForRoom(roomId: string): string
  isRoomConnected(roomId: string): Promise<boolean>
  catalogForRoom(roomId: string): CatalogProvider | null
  playbackProviderForRoom(roomId: string): ServerPlaybackProvider | null
}

export interface ProviderRegistry {
  readonly builtinCatalog: CatalogProvider
  readonly demoAdapter: ClientPlaybackAdapter
  readonly manualAdapter: ClientPlaybackAdapter
  readonly createCustomTrack: CustomTrackFactory
  readonly spotify: SpotifyGate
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
    sessionKeyForRoom: (roomId) => `room:${roomId}`,
    isRoomConnected: async () => false,
    catalogForRoom: () => null,
    playbackProviderForRoom: () => null,
  }
}
