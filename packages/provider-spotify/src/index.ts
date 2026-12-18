/**
 * @firstbeat/provider-spotify — Spotify adapter behind a capability and authorization boundary.
 *
 * DISABLED BY DEFAULT: Spotify's Developer Policy prohibits games ("Do not create a game, including
 * trivia quizzes."). Every factory throws unless SPOTIFY_GAMEPLAY_ENABLED === 'true' and the app is
 * configured; only the config/availability helpers work while disabled.
 * See docs/SPOTIFY_FEASIBILITY.md.
 */
export {
  SPOTIFY_ACCOUNTS_BASE_URL,
  SPOTIFY_API_BASE_URL,
  SPOTIFY_CONNECT_SCOPES,
  SPOTIFY_PLAYLIST_SCOPES,
  SPOTIFY_PLAYLIST_WRITE_SCOPES,
  SPOTIFY_POLICY_NOTE,
  SPOTIFY_WEB_PLAYBACK_SDK_SCOPE,
  assertSpotifyEnabled,
  loadSpotifyConfig,
  spotifyAvailability,
} from './config'
export type { EnabledSpotifyConfig, SpotifyConfig } from './config'
export {
  SpotifyApiError,
  SpotifyAuthError,
  SpotifyGameplayDisabledError,
  SpotifyNotConfiguredError,
} from './errors'
export type { SpotifyAuthErrorCode } from './errors'
export { FileSpotifyTokenStore, InMemorySpotifyTokenStore } from './token-store'
export type { SpotifyTokenSet, SpotifyTokenStore } from './token-store'
export {
  ACCESS_TOKEN_REFRESH_SKEW_MS,
  AUTH_STATE_TTL_MS,
  MAX_PENDING_AUTHORIZATIONS,
  REFRESH_TOKEN_MAX_AGE_MS,
  createSpotifyAuthProvider,
} from './auth'
export type { SpotifyAccessTokenSource, SpotifyAuthDeps, SpotifyAuthProvider } from './auth'
export {
  CODE_VERIFIER_LENGTH,
  codeChallengeS256,
  generateCodeVerifier,
  generateState,
} from './pkce'
export {
  SPOTIFY_CATALOG_CAPABILITIES,
  SPOTIFY_SEARCH_LIMIT_MAX,
  createSpotifyCatalog,
} from './catalog'
export type { SpotifyCatalogDeps } from './catalog'
export {
  SPOTIFY_PLAYBACK_CAPABILITIES,
  chooseSpotifyDevice,
  createSpotifyDeviceLookup,
  createSpotifyDevices,
  createSpotifyPlaybackProvider,
  errorCodeOf as spotifyErrorCodeOf,
  listSpotifyDevices,
} from './playback'
export type {
  SpotifyCallFailure,
  SpotifyDevice,
  SpotifyDeviceList,
  SpotifyDeviceStatus,
  SpotifyPlaybackDeps,
  SpotifyPlaybackErrorCode,
} from './playback'
export { SPOTIFY_TRACK_ID_PATTERN, parseSpotifyTrack } from './mapping'
export { MAX_PLAYLIST_TRACKS, createSpotifyPlaylists, isSpotifyPlaylistId } from './playlists'
export type { CreatedPlaylist, SpotifyPlaylist } from './playlists'
export {
  CLIP_END_MARGIN_MS,
  createSpotifyPlayabilityCheck,
  fitClipStartMs,
  pickSpotifyMatch,
  resolveSpotifyTrack,
  simplifyForMatch,
} from './resolve'
export type { ResolvedSpotifyTrack, SpotifyResolveCache } from './resolve'
