/**
 * Music Intelligence Engine — PUBLIC API CONTRACT (signatures fixed by the Lead; Agent C implements).
 */
import type { Rng } from '@firstbeat/shared'

/** Authorized/curated segment markers for a SPECIFIC recording version. */
export interface ClipMarker {
  /** Must equal the track id the marker was authored for (version-specific). */
  trackId: string
  startMs: number
  label?: string
}

export interface ClipSelectionInput {
  trackId: string
  /** Known duration of THIS recording, or null if unknown. */
  durationMs: number | null
  clipDurationMs: number
  /** false → deterministic early offset instead of a random window. */
  randomStart: boolean
  rng: Rng
  /** Start positions previously used for this track (avoid repeating the same window). */
  previousStartsMs?: number[]
  markers?: ClipMarker[]
}

export { selectClipWindow } from './clip-selection'

// Extension point (additive): strategy pipeline for future authorized segment data,
// difficulty estimation and adaptive difficulty. See docs/MUSIC_PROVIDER_ARCHITECTURE.md.
export {
  CLIP_SELECTION_DEFAULTS,
  DEFAULT_CLIP_STRATEGIES,
  createClipSelector,
  curatedMarkerStrategy,
  fixedOffsetStrategy,
  randomWindowStrategy,
  shortTrackStrategy,
  unknownDurationStrategy,
} from './clip-selection'
export type { ClipRequest, ClipStrategy } from './clip-selection'
