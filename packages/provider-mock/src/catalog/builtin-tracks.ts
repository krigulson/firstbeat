/**
 * The built-in curated catalog: real, well-known recordings described by facts only.
 *
 * Curation rules (see docs/MUSIC_PROVIDER_ARCHITECTURE.md):
 * - original recordings only (no covers, no re-recordings), `version: 'original'`;
 * - `originalYear` = first release of that recording (album or single, whichever came first);
 *   Eurovision entries use the contest year (Estonian national-final entries are `approximate`);
 * - songs whose first-release year the curators were not confident about were left out;
 * - durations are approximate (typical album/single version) and only steer clip selection;
 * - genre/region/theme tags are editorial judgement calls.
 */
import type { Track } from '@firstbeat/shared'
import { CHRISTMAS_TRACKS } from './data/christmas'
import { CLASSIC_TRACKS } from './data/classics'
import { ESTONIAN_TRACKS } from './data/estonian'
import { EUROVISION_TRACKS } from './data/eurovision'
import { SOUNDTRACK_TRACKS } from './data/soundtracks'
import { TRACKS_1970S } from './data/1970s'
import { TRACKS_1980S } from './data/1980s'
import { TRACKS_1990S } from './data/1990s'
import { TRACKS_2000S } from './data/2000s'
import { TRACKS_2010S } from './data/2010s'
import { TRACKS_2020S } from './data/2020s'

/** Every built-in track, ids `builtin:<slug>`. Treat as read-only. */
export const BUILTIN_TRACKS: Track[] = [
  ...ESTONIAN_TRACKS,
  ...EUROVISION_TRACKS,
  ...CHRISTMAS_TRACKS,
  ...SOUNDTRACK_TRACKS,
  ...CLASSIC_TRACKS,
  ...TRACKS_1970S,
  ...TRACKS_1980S,
  ...TRACKS_1990S,
  ...TRACKS_2000S,
  ...TRACKS_2010S,
  ...TRACKS_2020S,
]
