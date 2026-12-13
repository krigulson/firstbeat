/**
 * Manual playback: a human (the round's DJ) plays the real recording from a source they can legally
 * use (their own music app, CD, …) on the shared speaker. FIRSTBEAT only tells them where to cue
 * and when to play/pause. No provider API is involved.
 */
import type { ClipWindow, ClientPlaybackSource, Track } from '@firstbeat/shared'
import type { ClientPlaybackAdapter, PlaybackCapabilities } from '@firstbeat/music-provider'

export const MANUAL_PLAYBACK_CAPABILITIES: Readonly<PlaybackCapabilities> = Object.freeze({
  mode: 'manual',
  execution: 'human_operator',
  /** A person plays the actual recording. */
  isRealAudio: true,
  startAtPosition: true,
  pauseResume: true,
  /** The DJ cues the start once; FIRSTBEAT does not ask for seeks during a clip. */
  seek: false,
  requiresUserAuth: false,
  requiresPremium: false,
}) as Readonly<PlaybackCapabilities>

export const manualPlaybackAdapter: ClientPlaybackAdapter = {
  capabilities: { ...MANUAL_PLAYBACK_CAPABILITIES },
  /**
   * Returns the cue sheet for the DJ. It contains the title and artists, so it must ONLY ever be
   * sent to the DJ's connection (who already knows the track) — never to the room, a guessing
   * player, a spectator or the TV view.
   */
  buildSource(track: Track, clip: ClipWindow): ClientPlaybackSource {
    return {
      kind: 'manual',
      cue: { title: track.title, artists: [...track.artists], startMs: clip.startMs },
    }
  },
}
