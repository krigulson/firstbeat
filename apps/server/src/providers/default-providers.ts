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
  FileSpotifyTokenStore,
  InMemorySpotifyTokenStore,
  SPOTIFY_CATALOG_CAPABILITIES,
  SPOTIFY_POLICY_NOTE,
  createSpotifyAuthProvider,
  createSpotifyCatalog,
  createSpotifyDevices,
  createSpotifyPlaylists,
  SPOTIFY_PLAYLIST_WRITE_SCOPES,
  SPOTIFY_PLAYLIST_SCOPES,
  createSpotifyPlayabilityCheck,
  createSpotifyPlaybackProvider,
  loadSpotifyConfig,
  spotifyAvailability,
} from '@firstbeat/provider-spotify'
import type { SpotifyCallFailure, SpotifyResolveCache } from '@firstbeat/provider-spotify'
import type { CatalogSource, Track } from '@firstbeat/shared'
import type { ServerConfig } from '../config'
import { createMusicBrainzYearLookup } from '@firstbeat/provider-musicbrainz'
import { createWikipediaFactLookup } from '@firstbeat/provider-wikipedia'
import { buildProviderInfo } from './provider-info'
import { disabledSpotifyGate, type ProviderRegistry, type SpotifyGate } from './provider-registry'

/**
 * One Spotify account per server (the owner's), shared by all of its rooms: connecting once is enough,
 * leaving a room or restarting the server keeps the connection (D-022).
 */
const ACCOUNT_KEY = 'account'
const PLAYLIST_CACHE_MS = 5 * 60_000
const sessionKeyForRoom = (_roomId: string): string => ACCOUNT_KEY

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
  logger.warn(
    'Spotify gameplay is ENABLED (SPOTIFY_GAMEPLAY_ENABLED=true). Spotify\'s Developer Policy prohibits games: private experiments only.',
  )
  // Persisted (~/.firstbeat/spotify.json, mode 0600) unless running tests.
  const tokenStore = config.spotifyTokenFile
    ? new FileSpotifyTokenStore(config.spotifyTokenFile)
    : new InMemorySpotifyTokenStore()
  const auth = createSpotifyAuthProvider(spotifyConfig, { tokenStore })
  const tokensForRoom = (roomId: string) => auth.tokenSource(sessionKeyForRoom(roomId))
  // Spotify's own error details (status, reason, message — never tokens) for diagnosing problems.
  const onError = (failure: SpotifyCallFailure) => logger.warn({ spotify: failure }, 'Spotify call failed')
  /** The host's device pick, kept for the account (all rooms) while the server runs. */
  let pickedDevice: string | null = null
  const preferredDeviceIdForRoom = (_roomId: string) => pickedDevice
  /** Track → Spotify recording, shared by playback and the Auto DJ check (one search per song). */
  const resolveCache: SpotifyResolveCache = new Map()
  const playback = createSpotifyPlaybackProvider({ config: spotifyConfig, tokensForRoom, onError, preferredDeviceIdForRoom, resolveCache })
  const isPlayable = createSpotifyPlayabilityCheck({ config: spotifyConfig, tokensForRoom, cache: resolveCache })
  const devices = createSpotifyDevices({ config: spotifyConfig, tokensForRoom, onError, preferredDeviceIdForRoom })
  const playlists = createSpotifyPlaylists({ config: spotifyConfig, tokens: auth.tokenSource(ACCOUNT_KEY) })
  /** Playlist id → songs, for a few minutes (a game reads the same playlists every round). */
  const playlistCache = new Map<string, { at: number; tracks: Track[] }>()
  const canReadPlaylists = async () => {
    const granted = await auth.grantedScopes(ACCOUNT_KEY)
    return SPOTIFY_PLAYLIST_SCOPES.every((s) => granted.includes(s))
  }
  return {
    gameplayEnabled: true,
    configured: true,
    policyNote: SPOTIFY_POLICY_NOTE,
    availability,
    catalogFilters: { ...SPOTIFY_CATALOG_CAPABILITIES.filters },
    auth,
    connectOrigin: spotifyConfig.redirectUri ? new URL(spotifyConfig.redirectUri).origin : null,
    sessionKeyForRoom,
    accountKey: () => ACCOUNT_KEY,
    isRoomConnected: (roomId) => auth.isConnected(sessionKeyForRoom(roomId)),
    isAccountConnected: () => auth.isConnected(ACCOUNT_KEY),
    catalogForRoom: (roomId) =>
      createSpotifyCatalog({
        config: spotifyConfig,
        tokens: auth.tokenSource(sessionKeyForRoom(roomId)),
        // Which category queries Spotify answers (diagnostics for genre tags such as estonian-pop).
        onQuery: ({ q, results }) => logger.info({ spotifyQuery: q, results }, 'Spotify category search'),
      }),
    playbackProviderForRoom: () => playback,
    playbackDevice: (roomId) => devices.lookup(roomId ?? ACCOUNT_KEY),
    async listDevices(roomId) {
      const res = await devices.list(roomId)
      if (res.status !== 'ok') return res
      return {
        status: 'ok',
        picked: pickedDevice !== null,
        devices: res.devices.map((d) => ({ ...d, chosen: d.id === res.chosenId })),
      }
    },
    canReadPlaylists,
    async listPlaylists() {
      if (!(await auth.isConnected(ACCOUNT_KEY))) return { status: 'not_authorized' }
      if (!(await canReadPlaylists())) return { status: 'needs_reconnect' }
      try {
        return { status: 'ok', playlists: await playlists.list() }
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Spotify playlists failed')
        return { status: 'error' }
      }
    },
    async playlistTracks(ids) {
      const out: Track[] = []
      for (const id of ids) {
        const cached = playlistCache.get(id)
        if (cached && Date.now() - cached.at < PLAYLIST_CACHE_MS) {
          out.push(...cached.tracks)
          continue
        }
        try {
          const tracks = await playlists.tracks(id)
          playlistCache.set(id, { at: Date.now(), tracks })
          logger.info({ playlistTracks: tracks.length }, 'Spotify playlist read')
          out.push(...tracks)
        } catch (err) {
          logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Spotify playlist songs failed')
        }
      }
      return out
    },
    async createGamePlaylist(name, description, songs) {
      if (!(await auth.isConnected(ACCOUNT_KEY))) return { status: 'not_authorized' }
      const granted = await auth.grantedScopes(ACCOUNT_KEY)
      if (!SPOTIFY_PLAYLIST_WRITE_SCOPES.every((s) => granted.includes(s))) return { status: 'needs_reconnect' }
      try {
        const created = await playlists.create(name, description, songs)
        logger.info({ added: created.added, skipped: created.skipped }, 'Spotify game playlist created')
        return { status: 'ok', url: created.url, added: created.added, skipped: created.skipped }
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Spotify game playlist failed')
        return { status: 'error' }
      }
    },
    isPlayable: (roomId, track) =>
      isPlayable(roomId, track).catch((err: unknown) => {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'Spotify playability check failed')
        return false
      }),
    selectDevice(_roomId, deviceId) {
      pickedDevice = deviceId
    },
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
    originalYears: config.musicBrainz.enabled
      ? createMusicBrainzYearLookup({ userAgent: config.musicBrainz.userAgent })
      : null,
    facts: config.facts.enabled ? createWikipediaFactLookup({ userAgent: config.facts.userAgent }) : null,
    catalogFor,
    forgetRoom: (roomId) => {
      spotifyCatalogs.delete(roomId)
      // The Spotify account is the server's, not the room's: it stays connected (D-022).
      spotify.forgetRoom?.(roomId)
    },
    providerInfo: () => buildProviderInfo({ builtinCatalog, spotify, builtinTrackCount: BUILTIN_TRACKS.length }),
  }
}
