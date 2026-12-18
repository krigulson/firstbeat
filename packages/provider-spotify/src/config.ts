/**
 * Spotify configuration and the gameplay gate.
 *
 * Spotify-backed gameplay is DISABLED by default because Spotify's Developer Policy prohibits games
 * (see docs/SPOTIFY_FEASIBILITY.md). Only `SPOTIFY_GAMEPLAY_ENABLED=true` switches it on — never in
 * committed config. The project owner does so locally for private experiments (DECISIONS D-014).
 */
import type { ProviderAvailability } from '@firstbeat/music-provider'
import { SpotifyGameplayDisabledError, SpotifyNotConfiguredError } from './errors'

export const SPOTIFY_ACCOUNTS_BASE_URL = 'https://accounts.spotify.com'
export const SPOTIFY_API_BASE_URL = 'https://api.spotify.com/v1'

/**
 * Scopes: Spotify Connect remote control (list devices / read player state, start / pause playback)
 * and reading the account's OWN playlists, which the host can pick as the game's song source (D-023).
 * No profile, library or write access is requested.
 */
export const SPOTIFY_PLAYLIST_SCOPES: readonly string[] = Object.freeze([
  'playlist-read-private',
  'playlist-read-collaborative',
])
/** Saving a game's songs as a new private playlist (D-024). */
export const SPOTIFY_PLAYLIST_WRITE_SCOPES: readonly string[] = Object.freeze(['playlist-modify-private'])
export const SPOTIFY_CONNECT_SCOPES: readonly string[] = Object.freeze([
  'user-read-playback-state',
  'user-modify-playback-state',
  ...SPOTIFY_PLAYLIST_SCOPES,
  ...SPOTIFY_PLAYLIST_WRITE_SCOPES,
])

/** Additional scope required ONLY if the Web Playback SDK were used (not implemented). */
export const SPOTIFY_WEB_PLAYBACK_SDK_SCOPE = 'streaming'

export const SPOTIFY_POLICY_NOTE =
  'Spotify gameplay is disabled. Spotify Developer Policy section III.2 states "Do not create a game, ' +
  'including trivia quizzes.", and section II.5 requires showing cover art and metadata during ' +
  'playback, which would reveal the answer. Personal-tier apps are also limited to 5 users and need a ' +
  'Premium app owner. The adapter stays behind SPOTIFY_GAMEPLAY_ENABLED and must remain off unless ' +
  'Spotify grants written approval. See docs/SPOTIFY_FEASIBILITY.md.'

export interface SpotifyConfig {
  /** Public client id (no client secret: Authorization Code with PKCE). */
  clientId: string | null
  redirectUri: string | null
  scopes: readonly string[]
  /** Optional SPOTIFY_DEVICE_NAME: the Spotify Connect device to play on (else the active one). */
  deviceName: string | null
  /** true only when SPOTIFY_GAMEPLAY_ENABLED === 'true' (exact string). */
  gameplayEnabled: boolean
  /** clientId and redirectUri are present and valid. */
  configured: boolean
  /** Developer-facing configuration problems (never contains secrets). Empty when fine. */
  problems: string[]
}

const CLIENT_ID_PATTERN = /^[A-Za-z0-9]{16,64}$/
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost'])

export function loadSpotifyConfig(env: Record<string, string | undefined>): SpotifyConfig {
  const problems: string[] = []
  const rawClientId = env.SPOTIFY_CLIENT_ID?.trim() || null
  const rawRedirect = env.SPOTIFY_REDIRECT_URI?.trim() || null
  const deviceName = env.SPOTIFY_DEVICE_NAME?.trim().slice(0, 100) || null

  let clientId: string | null = null
  if (rawClientId) {
    if (CLIENT_ID_PATTERN.test(rawClientId)) clientId = rawClientId
    else problems.push('SPOTIFY_CLIENT_ID does not look like a Spotify client id.')
  }

  let redirectUri: string | null = null
  if (rawRedirect) {
    const problem = redirectUriProblem(rawRedirect)
    if (problem) problems.push(problem)
    else redirectUri = rawRedirect
  }

  if (env.SPOTIFY_CLIENT_SECRET) {
    problems.push(
      'SPOTIFY_CLIENT_SECRET is ignored: Authorization Code with PKCE needs no client secret. Remove it.',
    )
  }

  return {
    clientId,
    redirectUri,
    scopes: SPOTIFY_CONNECT_SCOPES,
    deviceName,
    gameplayEnabled: env.SPOTIFY_GAMEPLAY_ENABLED === 'true',
    configured: clientId != null && redirectUri != null,
    problems,
  }
}

function redirectUriProblem(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'SPOTIFY_REDIRECT_URI is not a valid absolute URL.'
  }
  if (url.hash) return 'SPOTIFY_REDIRECT_URI must not contain a fragment.'
  if (url.username || url.password) return 'SPOTIFY_REDIRECT_URI must not contain credentials.'
  if (url.protocol === 'https:') return null
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) return null
  return 'SPOTIFY_REDIRECT_URI must use https (plain http is only accepted for a loopback address).'
}

/** Availability for ProviderInfo. Policy first: gameplay off → policy_restricted. */
export function spotifyAvailability(config: SpotifyConfig): ProviderAvailability {
  if (!config.gameplayEnabled) {
    return {
      available: false,
      reason: 'policy_restricted',
      detail: 'Spotify gameplay is disabled (Spotify Developer Policy prohibits games).',
    }
  }
  if (!config.configured) {
    return {
      available: false,
      reason: 'not_configured',
      detail: 'SPOTIFY_CLIENT_ID / SPOTIFY_REDIRECT_URI missing or invalid.',
    }
  }
  return { available: true }
}

/** A configuration that passed the gate: gameplay explicitly enabled and fully configured. */
export interface EnabledSpotifyConfig extends SpotifyConfig {
  clientId: string
  redirectUri: string
  gameplayEnabled: true
  configured: true
}

/** Throws unless gameplay is explicitly enabled AND configured. Every factory calls this first. */
export function assertSpotifyEnabled(
  config: SpotifyConfig,
): asserts config is EnabledSpotifyConfig {
  if (!config.gameplayEnabled) throw new SpotifyGameplayDisabledError()
  if (!config.configured || !config.clientId || !config.redirectUri)
    throw new SpotifyNotConfiguredError()
}
