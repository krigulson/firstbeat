/**
 * Spotify track JSON → FIRSTBEAT Track.
 *
 * Year honesty: Spotify exposes the release date of the ALBUM this track object belongs to. For
 * remasters, compilations, deluxe editions and "best of" albums that is NOT the original release
 * year, so it is mapped as `yearSource: 'provider_release_date'`, `yearReliability: 'approximate'`.
 */
import type { RecordingVersion, Track } from '@firstbeat/shared'
import { isRecord } from './util'

/** Spotify base-62 track id. */
export const SPOTIFY_TRACK_ID_PATTERN = /^[0-9A-Za-z]{22}$/

const VERSION_WORDS =
  /\b(remaster(ed)?|live|edit|version|mono|stereo|mix|remix|demo|acoustic|single|deluxe|anniversary)\b/i

export function spotifyTrackIdOf(trackId: string): string | null {
  if (!trackId.startsWith('spotify:')) return null
  const id = trackId.slice('spotify:'.length)
  return SPOTIFY_TRACK_ID_PATTERN.test(id) ? id : null
}

export function parseSpotifyTrack(json: unknown): Track | null {
  if (!isRecord(json)) return null
  const { id, name, artists, duration_ms, album, external_urls, is_local } = json
  if (is_local === true) return null
  if (typeof id !== 'string' || !SPOTIFY_TRACK_ID_PATTERN.test(id)) return null
  if (typeof name !== 'string' || !name.trim()) return null
  const artistNames = Array.isArray(artists)
    ? artists.flatMap((a) =>
        isRecord(a) && typeof a.name === 'string' && a.name.trim() ? [a.name] : [],
      )
    : []
  if (artistNames.length === 0) return null

  const albumRecord = isRecord(album) ? album : {}
  const albumName = typeof albumRecord.name === 'string' ? albumRecord.name : ''
  const year = parseReleaseYear(albumRecord.release_date)
  const baseTitle = stripVersionInfo(name)
  const openUrl =
    isRecord(external_urls) &&
    typeof external_urls.spotify === 'string' &&
    external_urls.spotify.startsWith('https://open.spotify.com/')
      ? external_urls.spotify
      : `https://open.spotify.com/track/${id}`

  return {
    id: `spotify:${id}`,
    provider: 'spotify',
    providerTrackId: id,
    title: name,
    titleAliases: baseTitle && baseTitle !== name ? [baseTitle] : [],
    artists: artistNames,
    artistAliases: [],
    originalYear: year,
    yearSource: year == null ? 'unknown' : 'provider_release_date',
    yearReliability: year == null ? 'unsupported' : 'approximate',
    durationMs:
      typeof duration_ms === 'number' && Number.isFinite(duration_ms) && duration_ms > 0
        ? Math.round(duration_ms)
        : null,
    artworkUrl: largestImageUrl(albumRecord.images),
    tags: { genres: [], regions: [], themes: [] },
    version: detectVersion(name, albumName),
    // Developer Policy: Spotify metadata/cover art must link back to Spotify.
    attribution: { label: 'Spotify', url: openUrl },
  }
}

export function parseReleaseYear(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const m = /^(\d{4})(-\d{2}){0,2}$/.exec(value)
  if (!m) return null
  const year = Number(m[1])
  return year >= 1900 && year <= 2100 ? year : null
}

/** "Song - Remastered 2011" / "Song (Live at X)" → "Song". Returns the input if nothing matched. */
export function stripVersionInfo(title: string): string {
  let out = title
  const dash = / - ([^-]+)$/.exec(out)
  if (dash && VERSION_WORDS.test(dash[1] ?? '')) out = out.slice(0, dash.index)
  const paren = /\s*[([]([^)\]]*)[)\]]\s*$/.exec(out)
  if (paren && VERSION_WORDS.test(paren[1] ?? '')) out = out.slice(0, paren.index)
  return out.trim() || title
}

export function detectVersion(title: string, albumName: string): RecordingVersion {
  const suffix =
    title === stripVersionInfo(title) ? '' : title.slice(stripVersionInfo(title).length)
  const text = `${suffix} ${albumName}`
  if (/\bremix\b/i.test(suffix)) return 'remix'
  if (/\blive\b/i.test(suffix)) return 'live'
  if (/\bremaster(ed)?\b/i.test(text)) return 'remaster'
  if (/\bedit\b/i.test(suffix)) return 'edit'
  // Spotify does not say whether this is the original recording.
  return 'unknown'
}

function largestImageUrl(images: unknown): string | null {
  if (!Array.isArray(images)) return null
  let best: { url: string; width: number } | null = null
  for (const img of images) {
    if (!isRecord(img) || typeof img.url !== 'string' || !img.url.startsWith('https://')) continue
    const width = typeof img.width === 'number' ? img.width : 0
    if (!best || width > best.width) best = { url: img.url, width }
  }
  return best?.url ?? null
}
