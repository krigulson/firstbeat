/**
 * RECOVER_AFTER_RESTART (docs/GAME_STATE_MACHINE.md §8): the server restored a persisted snapshot.
 *
 * - Every participant is marked disconnected as of `now` (their sockets are gone; they reconnect).
 *   This is done directly, without the disconnect side effects (e.g. a pending DJ review is NOT
 *   auto-rejected — the interrupted round is discarded instead).
 * - No deadline that elapsed during the downtime is processed: the round phase timer is frozen
 *   (and re-armed in full), grace periods count from `now`, attempt / play-start deadlines belong to
 *   the discarded round. The facade also refuses tick() / other commands until this command ran.
 * - A round in progress before its reveal restarts from TRACK_SELECTION with the same DJ and
 *   round number. Points already awarded stay in the scores; the interrupted track is excluded.
 * - A revealed round (TRACK_REVEAL / ROUND_COMPLETE) continues with that phase's full timer.
 * - In-game, the room waits in RECOVERING (`server_restart`) until the host sends RESUME.
 */
import type { Ctx } from './context'
import { setPhaseUnderSuspension, suspend } from './context'
import { pruneSpectators } from './membership'
import { requestSuggestions, resetRoundTrack } from './round-flow'
import { isRoundPhase } from './transitions'

export function recoverAfterRestart(ctx: Ctx, at: number): void {
  const s = ctx.s
  for (const p of s.players) {
    p.connected = false
    p.disconnectedAt = at
  }
  for (const sp of s.spectators) {
    sp.connected = false
    sp.disconnectedAt = at
  }
  pruneSpectators(s)
  const round = s.round
  if (!round || !isRoundPhase(s.phase)) return
  const t = ctx.deps.timing
  suspend(ctx, 'RECOVERING', 'server_restart', at)
  if (!round.reveal) {
    if (round.track && s.game && !s.game.playedTrackIds.includes(round.track.id)) {
      s.game.playedTrackIds.push(round.track.id)
    }
    resetRoundTrack(s, round, at)
    // Auto DJ has nobody to pick: shortly after the host resumes, the timer picks a song.
    const selectionMs = s.settings.djMode === 'auto' ? 1_000 : s.settings.trackSelectionTimeSec * 1000
    setPhaseUnderSuspension(ctx, 'TRACK_SELECTION', at, selectionMs)
    requestSuggestions(ctx)
    return
  }
  s.suspension!.remainingMs = s.phase === 'TRACK_REVEAL' ? t.trackRevealMs : t.roundCompleteMs
}
