import type { Logger } from 'pino'
import type { CatalogProvider } from '@firstbeat/music-provider'
import {
  BUILTIN_TRACKS,
  createBuiltinCatalog,
  createCustomTrack,
  demoPlaybackAdapter,
  manualPlaybackAdapter,
} from '@firstbeat/provider-mock'
import {
  InMemorySpotifyTokenStore,
  SPOTIFY_CATALOG_CAPABILITIES,
  SPOTIFY_POLICY_NOTE,
  createSpotifyAuthProvider,
  createSpotifyCatalog,
  createSpotifyPlaybackProvider,
  loadSpotifyConfig,
  spotifyAvailability,
} from '@firstbeat/provider-spotify'
import type { CatalogSource } from '@firstbeat/shared'
import type { ServerConfig } from '../config'
import { buildProviderInfo } from './provider-info'
import { disabledSpotifyGate, type ProviderRegistry, type SpotifyGate } from './provider-registry'

const sessionKeyForRoom = (roomId: string): string => `room:${roomId}`

/**
 * Spotify stays behind its policy gate: unless SPOTIFY_GAMEPLAY_ENABLED=true AND the app is
 * configured, no Spotify factory is even constructed (they throw when disabled).
 */
function createSpotifyGate(config: ServerConfig, logger: Logger): SpotifyGate {
  const spotifyConfig = loadSpotifyConfig(config.spotifyEnv)
  for (const problem of spotifyConfig.problems) logger.warn({ problem }, 'Spotify configuration problem')
  const availability = spotifyAvailability(spotifyConfig)
  if (!availability.available) {
    return disabledSpotifyGate(SPOTIFY_POLICY_NOTE, spotifyConfig.configured, availability)
  }
  logger.warn('Spotify gameplay is ENABLED (SPOTIFY_GAMEPLAY_ENABLED=true). Written approval from Spotify is required.')
  const tokenStore = new InMemorySpotifyTokenStore()
  const auth = createSpotifyAuthProvider(spotifyConfig, { tokenStore })
  const playback = createSpotifyPlaybackProvider({
    config: spotifyConfig,
    tokensForRoom: (roomId) => auth.tokenSource(sessionKeyForRoom(roomId)),
  })
  return {
    gameplayEnabled: true,
    configured: true,
    policyNote: SPOTIFY_POLICY_NOTE,
    availability,
    catalogFilters: { ...SPOTIFY_CATALOG_CAPABILITIES.filters },
    auth,
    sessionKeyForRoom,
    isRoomConnected: (roomId) => auth.isConnected(sessionKeyForRoom(roomId)),
    catalogForRoom: (roomId) =>
      createSpotifyCatalog({ config: spotifyConfig, tokens: auth.tokenSource(sessionKeyForRoom(roomId)) }),
    playbackProviderForRoom: () => playback,
  }
}

/** Production provider wiring: built-in catalog, demo + manual playback, gated Spotify. */
export function createDefaultProviders(config: ServerConfig, logger: Logger): ProviderRegistry {
  const builtinCatalog = createBuiltinCatalog()
  const spotify = createSpotifyGate(config, logger)
  const spotifyCatalogs = new Map<string, CatalogProvider>()

  const catalogFor = (roomId: string, source: CatalogSource): CatalogProvider => {
    if (source !== 'spotify' || !spotify.gameplayEnabled) return builtinCatalog
    let catalog = spotifyCatalogs.get(roomId)
    if (!catalog) {
      catalog = spotify.catalogForRoom(roomId) ?? builtinCatalog
      spotifyCatalogs.set(roomId, catalog)
    }
    return catalog
  }

  return {
    builtinCatalog,
    demoAdapter: demoPlaybackAdapter,
    manualAdapter: manualPlaybackAdapter,
    createCustomTrack,
    spotify,
    catalogFor,
    forgetRoom: (roomId) => {
      spotifyCatalogs.delete(roomId)
      // A closed room must not keep a live Spotify grant (tokens are per room session key).
      const auth = spotify.auth
      if (auth) {
        auth.disconnect(spotify.sessionKeyForRoom(roomId)).catch((err: unknown) => {
          logger.warn({ err, roomId }, 'failed to forget Spotify tokens of a closed room')
        })
      }
    },
    providerInfo: () => buildProviderInfo({ builtinCatalog, spotify, builtinTrackCount: BUILTIN_TRACKS.length }),
  }
}
