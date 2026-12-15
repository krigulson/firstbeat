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
import { parseSpotifyTrack } from './mapping'
import { isRecord } from './util'

export interface SpotifyPlaylist {
  id: string
  name: string
  trackCount: number | null
  /** Owned by (or collaborative for) this account: Spotify gives its songs. */
  readable: boolean
  imageUrl: string | null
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
