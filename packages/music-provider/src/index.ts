/**
 * Music provider contracts (owned by the Lead; implementations owned by Agent C).
 *
 * Responsibilities are split so that providers can mix and match:
 *   CatalogProvider   – discovery, search, suggestions, track metadata, playlists
 *   PlaybackProvider  – executes playback for a room (prepare/play/pause/resume/stop) and
 *                       reports observed playback state
 *   AuthProvider      – optional OAuth connection for providers that need user authorization
 *
 * The Game Engine never imports this package. The server composes providers and translates
 * engine PlaybackRequests into provider calls.
 */
import type {
  CategoryId,
  ClientPlaybackSource,
  ClipWindow,
  CustomTrackInput,
  FilterKind,
  MetadataReliability,
  PlaybackMode,
  PlaybackReportStatus,
  Rng,
  Track,
} from '@firstbeat/shared'

// ───────────────────────────── Capabilities ─────────────────────────────

export interface CatalogCapabilities {
  search: boolean
  suggestions: boolean
  playlists: boolean
  artwork: boolean
  /** How reliably each category filter kind can be applied. */
  filters: Record<FilterKind, MetadataReliability>
  /** Reliability of ORIGINAL release year (not remaster/compilation release date). */
  originalReleaseYear: MetadataReliability
  durations: boolean
}

export interface PlaybackCapabilities {
  mode: PlaybackMode
  /**
   * client_device  – commands are relayed to a browser device in the room (demo synth)
   * human_operator – a person executes cue/play/pause (manual mode; the DJ)
   * server_api     – the server drives a remote player via provider API (Spotify Connect)
   */
  execution: 'client_device' | 'human_operator' | 'server_api'
  /** true only when real recordings are played. */
  isRealAudio: boolean
  startAtPosition: boolean
  pauseResume: boolean
  seek: boolean
  requiresUserAuth: boolean
  requiresPremium: boolean
}

export type ProviderAvailability =
  | { available: true }
  | {
      available: false
      /** Stable reason code, mapped to i18n text by the client. */
      reason: 'not_configured' | 'policy_restricted' | 'not_authorized' | 'premium_required' | 'no_device' | 'error'
      detail?: string
    }

// ───────────────────────────── Catalog ─────────────────────────────

export interface SuggestRequest {
  categoryIds: CategoryId[]
  excludeTrackIds: string[]
  limit: number
  rng: Rng
}

export interface SearchRequest {
  query: string
  /** Optional: restrict to the room's categories where supported. */
  categoryIds?: CategoryId[]
  excludeTrackIds: string[]
  limit: number
}

export interface CategorySupport {
  supported: boolean
  /** Worst reliability among the filter kinds used by the combination. */
  reliability: MetadataReliability
  /** Approximate number of eligible tracks, if the provider can tell. */
  estimatedTrackCount: number | null
}

export interface CatalogProvider {
  readonly source: 'builtin' | 'spotify'
  readonly displayName: string
  capabilities(): CatalogCapabilities
  availability(): Promise<ProviderAvailability>
  /** Whether (and how reliably) this provider can serve a category combination. */
  categorySupport(categoryIds: CategoryId[]): CategorySupport
  /** Random eligible tracks matching the categories, excluding already-played ids. */
  suggest(request: SuggestRequest): Promise<Track[]>
  search(request: SearchRequest): Promise<Track[]>
  getTrack(trackId: string): Promise<Track | null>
}

/** Builds a Track from DJ-entered data (custom track in manual mode). */
export type CustomTrackFactory = (input: CustomTrackInput, newId: () => string) => Track

// ───────────────────────────── Playback ─────────────────────────────

export interface PlaybackObservation {
  commandId: string
  roundNumber: number
  status: PlaybackReportStatus
  positionMs?: number
  errorCode?: string
}

/**
 * For client_device / human_operator providers: converts an engine prepare request into the
 * payload sent to the controlling browser. Must not leak metadata to a device that isn't
 * allowed to know it (demo → opaque synth spec only; manual → only ever sent to the DJ).
 */
export interface ClientPlaybackAdapter {
  readonly capabilities: PlaybackCapabilities
  buildSource(track: Track, clip: ClipWindow): ClientPlaybackSource
}

/** Context for a server-driven playback session (one per room). */
export interface ServerPlaybackSessionContext {
  roomId: string
  /** Called whenever the provider observes a state change; the server forwards to the engine. */
  report: (observation: PlaybackObservation) => void
}

/** For server_api providers (e.g. Spotify Connect). */
export interface ServerPlaybackSession {
  readonly capabilities: PlaybackCapabilities
  availability(): Promise<ProviderAvailability>
  prepare(commandId: string, roundNumber: number, track: Track, clip: ClipWindow): Promise<void>
  play(commandId: string, roundNumber: number, atServerTime: number, fromClipMs: number): Promise<void>
  pause(commandId: string, roundNumber: number): Promise<void>
  /** `fadeOut`: lower the volume over ~2 s before stopping, then restore it (D-024). */
  stop(commandId: string, roundNumber: number, options?: { fadeOut?: boolean }): Promise<void>
  /**
   * TRACK_REVEAL (D-024): keep the revealed song playing past the clip (resume it if paused) until
   * `stop`. Optional: without it the song stops at the reveal.
   */
  playOn?(commandId: string, roundNumber: number, atServerTime: number, fromClipMs: number): Promise<void>
  dispose(): Promise<void>
}

export interface ServerPlaybackProvider {
  readonly mode: PlaybackMode
  readonly capabilities: PlaybackCapabilities
  availability(): Promise<ProviderAvailability>
  createSession(context: ServerPlaybackSessionContext): ServerPlaybackSession
}

// ───────────────────────────── Auth ─────────────────────────────

export interface OAuthStartResult {
  authorizeUrl: string
  /** Opaque state stored server-side, bound to the requesting session. */
  state: string
}

export interface AuthProvider {
  readonly provider: 'spotify'
  isConfigured(): boolean
  /** Starts Authorization Code + PKCE. The code verifier stays on the server. */
  startAuthorization(sessionKey: string): Promise<OAuthStartResult>
  completeAuthorization(params: { state: string; code: string }): Promise<{ sessionKey: string }>
  isConnected(sessionKey: string): Promise<boolean>
  disconnect(sessionKey: string): Promise<void>
}
