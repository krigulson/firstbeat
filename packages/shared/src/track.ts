import type { GenreId, RegionId, ThemeId } from './categories'

/** How reliable a piece of provider metadata is. Never present 'approximate' as exact. */
export type MetadataReliability = 'reliable' | 'approximate' | 'unsupported'

export type ProviderId = 'builtin' | 'spotify' | 'custom' | (string & {})

/** Where the "original release year" came from. */
export type YearSource =
  | 'curated' // hand-verified original release year in the built-in catalog
  | 'provider_original' // provider explicitly exposes an original-release date
  | 'provider_release_date' // provider's release date of THIS release (may be a remaster/compilation)
  | 'reference_database' // first release of the recording in a public reference database (MusicBrainz)
  | 'user_entered' // typed by the DJ for a custom track
  | 'unknown'

/** Which version of a recording this is. Clip markers/timestamps are only valid for the same version. */
export type RecordingVersion = 'original' | 'remaster' | 'live' | 'edit' | 'remix' | 'unknown'

export interface TrackTags {
  genres: GenreId[]
  regions: RegionId[]
  themes: ThemeId[]
}

/**
 * Full, server-side track model. NEVER send this to guessing players before TRACK_REVEAL.
 * The DJ sees a TrackCandidate; everyone sees RevealedTrack after the reveal.
 */
export interface Track {
  /** Globally unique: `${provider}:${providerTrackId}`. */
  id: string
  provider: ProviderId
  providerTrackId: string
  title: string
  /** Accepted alternative titles (translations, common short names). */
  titleAliases: string[]
  /** Primary artist first. Featured artists may follow. */
  artists: string[]
  /** Accepted alternative artist names (stage names, abbreviations). */
  artistAliases: string[]
  /** Original release year of the composition's first release, when known. */
  originalYear: number | null
  yearSource: YearSource
  yearReliability: MetadataReliability
  durationMs: number | null
  artworkUrl: string | null
  tags: TrackTags
  version: RecordingVersion
  /** Required provider attribution (e.g. a link back) to show at reveal, if any. */
  attribution: { label: string; url: string } | null
}

/** What the DJ sees while choosing (the DJ is allowed to know the track). */
export interface TrackCandidate {
  id: string
  title: string
  artists: string[]
  year: number | null
  yearReliability: MetadataReliability
  durationMs: number | null
  artworkUrl: string | null
}

/** What everyone sees after the reveal. */
export interface RevealedTrack {
  title: string
  artists: string[]
  year: number | null
  yearReliability: MetadataReliability
  artworkUrl: string | null
  attribution: { label: string; url: string } | null
}

export function toTrackCandidate(t: Track): TrackCandidate {
  return {
    id: t.id,
    title: t.title,
    artists: [...t.artists],
    year: t.originalYear,
    yearReliability: t.yearReliability,
    durationMs: t.durationMs,
    artworkUrl: t.artworkUrl,
  }
}

export function toRevealedTrack(t: Track): RevealedTrack {
  return {
    title: t.title,
    artists: [...t.artists],
    year: t.originalYear,
    yearReliability: t.yearReliability,
    artworkUrl: t.artworkUrl,
    attribution: t.attribution,
  }
}

/** Track entered by hand by the DJ (manual playback mode, any song). */
export interface CustomTrackInput {
  title: string
  artist: string
  year: number | null
}

/** A clip window inside a track, chosen by the Music Intelligence Engine. */
export interface ClipWindow {
  startMs: number
  durationMs: number
  /** How the start was chosen; useful for diagnostics and tests. */
  strategy: 'random_window' | 'fixed_offset' | 'fallback_unknown_duration' | 'curated_marker'
}
