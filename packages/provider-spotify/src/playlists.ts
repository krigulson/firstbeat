/**
 * The account's OWN Spotify playlists as a song source (D-023). Spotify's Personal tier returns the
 * songs only of playlists the user owns (or collaborates on); for anyone else's playlist (including
 * Spotify's editorial ones) it returns metadata only. FIRSTBEAT respects that: other playlists are
 * listed as "copy it to your own playlist first" and never read any other way.
 */
import type { Track } from '@firstbeat/shared'
import { createSpotifyApiClient } from './api-client'
import type { SpotifyApiClient } from './api-client'
import type { SpotifyAccessTokenSource } from './auth'
import { assertSpotifyEnabled } from './config'
import type { SpotifyConfig } from './config'
import { SpotifyApiError } from './errors'
import { parseSpotifyTrack, spotifyTrackIdOf } from './mapping'
import { resolveSpotifyTrack } from './resolve'
import { isRecord } from './util'

export interface SpotifyPlaylist {
  id: string
  name: string
  trackCount: number | null
  /** Owned by (or collaborative for) this account: Spotify gives its songs. */
  readable: boolean
  imageUrl: string | null
}

export interface CreatedPlaylist {
  id: string
  url: string
  added: number
  /** Songs Spotify does not have (no strict match). */
  skipped: number
}

const PAGE = 50
const MAX_PLAYLISTS = 200
/** Songs read per playlist (a party needs far fewer; keeps requests bounded). */
export const MAX_PLAYLIST_TRACKS = 500
const PLAYLIST_ID = /^[0-9A-Za-z]{22}$/

export function isSpotifyPlaylistId(id: string): boolean {
  return PLAYLIST_ID.test(id)
}

function smallestImage(images: unknown): string | null {
  if (!Array.isArray(images)) return null
  const urls = images.filter((i) => isRecord(i) && typeof i.url === 'string' && i.url.startsWith('https://'))
  const pick = urls[urls.length - 1] ?? urls[0]
  return isRecord(pick) && typeof pick.url === 'string' ? pick.url : null
}

function total(p: Record<string, unknown>): number | null {
  for (const key of ['items', 'tracks']) {
    const v = p[key]
    if (isRecord(v) && typeof v.total === 'number') return v.total
  }
  return null
}

export function createSpotifyPlaylists(deps: {
  config: SpotifyConfig
  tokens: SpotifyAccessTokenSource
  fetch?: typeof fetch
}): {
  list(): Promise<SpotifyPlaylist[]>
  tracks(playlistId: string): Promise<Track[]>
  create(name: string, description: string, songs: readonly Track[]): Promise<CreatedPlaylist>
} {
  assertSpotifyEnabled(deps.config)
  const api: SpotifyApiClient = createSpotifyApiClient({ tokens: deps.tokens, fetch: deps.fetch })

  return {
    async list() {
      const me = await api.request('GET', '/me')
      const meId = isRecord(me) && typeof me.id === 'string' ? me.id : null
      const out: SpotifyPlaylist[] = []
      for (let offset = 0; offset < MAX_PLAYLISTS; offset += PAGE) {
        const body = await api.request('GET', '/me/playlists', { query: { limit: PAGE, offset } })
        const items = isRecord(body) && Array.isArray(body.items) ? body.items : []
        for (const p of items) {
          if (!isRecord(p) || typeof p.id !== 'string' || !isSpotifyPlaylistId(p.id)) continue
          const owner = isRecord(p.owner) && typeof p.owner.id === 'string' ? p.owner.id : null
          out.push({
            id: p.id,
            name: typeof p.name === 'string' && p.name.trim() ? p.name : '—',
            trackCount: total(p),
            readable: (meId != null && owner === meId) || p.collaborative === true,
            imageUrl: smallestImage(p.images),
          })
        }
        if (items.length < PAGE) break
      }
      return out
    },

    /**
     * A new PRIVATE playlist with the given songs (D-024). Built-in songs are found on Spotify by
     * title + artist (strict match); songs Spotify doesn't have are skipped.
     */
    async create(name, description, songs) {
      const uris: string[] = []
      for (const song of songs) {
        const id = song.provider === 'spotify' ? spotifyTrackIdOf(song.id) : (await resolveSpotifyTrack(api, song).catch(() => null))?.id
        const uri = id ? `spotify:track:${id}` : null
        if (uri && !uris.includes(uri)) uris.push(uri)
      }
      const body = { name: name.slice(0, 100), description: description.slice(0, 300), public: false }
      let created: unknown
      try {
        created = await api.request('POST', '/me/playlists', { body })
      } catch (err) {
        // Older API: create under the user's id.
        if (!(err instanceof SpotifyApiError) || (err.status !== 404 && err.status !== 405)) throw err
        const me = await api.request('GET', '/me')
        const meId = isRecord(me) && typeof me.id === 'string' ? me.id : null
        if (!meId) throw err
        created = await api.request('POST', `/users/${encodeURIComponent(meId)}/playlists`, { body })
      }
      const id = isRecord(created) && typeof created.id === 'string' ? created.id : null
      if (!id || !isSpotifyPlaylistId(id)) throw new SpotifyApiError(502, 'BAD_RESPONSE', 'Spotify did not return a playlist id')
      const urls = isRecord(created) && isRecord(created.external_urls) ? created.external_urls : null
      const url = urls && typeof urls.spotify === 'string' && urls.spotify.startsWith('https://') ? urls.spotify : `https://open.spotify.com/playlist/${id}`
      // `/items` replaced `/tracks` in 2026; fall back if the new path is missing.
      let path = `/playlists/${id}/items`
      for (let i = 0; i < uris.length; i += 100) {
        const chunk = uris.slice(i, i + 100)
        try {
          await api.request('POST', path, { body: { uris: chunk } })
        } catch (err) {
          if (i === 0 && path.endsWith('/items') && err instanceof SpotifyApiError && err.status === 404) {
            path = `/playlists/${id}/tracks`
            await api.request('POST', path, { body: { uris: chunk } })
          } else throw err
        }
      }
      return { id, url, added: uris.length, skipped: songs.length - uris.length }
    },

    async tracks(playlistId) {
      if (!isSpotifyPlaylistId(playlistId)) return []
      const out: Track[] = []
      // `/items` replaced `/tracks` in 2026; the older path is tried if the new one is missing.
      let path = `/playlists/${playlistId}/items`
      for (let offset = 0; offset < MAX_PLAYLIST_TRACKS; offset += PAGE) {
        let body: unknown
        try {
          body = await api.request('GET', path, { query: { limit: PAGE, offset } })
        } catch (err) {
          if (offset === 0 && path.endsWith('/items') && err instanceof SpotifyApiError && err.status === 404) {
            path = `/playlists/${playlistId}/tracks`
            offset -= PAGE
            continue
          }
          throw err
        }
        const items = isRecord(body) && Array.isArray(body.items) ? body.items : []
        for (const entry of items) {
          if (!isRecord(entry)) continue
          const track = parseSpotifyTrack(entry.item ?? entry.track)
          if (track) out.push(track)
        }
        if (items.length < PAGE) break
      }
      return out
    },
  }
}
