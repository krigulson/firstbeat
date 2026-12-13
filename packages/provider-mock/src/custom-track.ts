/**
 * Custom tracks typed in by the DJ (manual playback mode). Input is expected to be validated with
 * `customTrackSchema` from @firstbeat/shared first; this factory re-checks the invariants it relies on.
 */
import type { Track } from '@firstbeat/shared'
import type { CustomTrackFactory } from '@firstbeat/music-provider'

export const createCustomTrack: CustomTrackFactory = (input, newId) => {
  const title = collapse(input.title)
  const artist = collapse(input.artist)
  if (!title || !artist) throw new RangeError('Custom track needs a non-empty title and artist')
  if (input.year != null && !Number.isInteger(input.year)) {
    throw new RangeError(`Custom track year must be an integer or null, got ${input.year}`)
  }
  const providerTrackId = newId()
  if (!providerTrackId) throw new Error('newId() returned an empty id')
  const track: Track = {
    id: `custom:${providerTrackId}`,
    provider: 'custom',
    providerTrackId,
    title,
    titleAliases: [],
    artists: [artist],
    artistAliases: [],
    originalYear: input.year,
    yearSource: 'user_entered',
    // A year typed by the DJ is not verified.
    yearReliability: input.year != null ? 'approximate' : 'unsupported',
    durationMs: null,
    artworkUrl: null,
    tags: { genres: [], regions: [], themes: [] },
    version: 'unknown',
    attribution: null,
  }
  return track
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}
