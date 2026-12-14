/**
 * BUZZ arbitration as a READ-ONLY decision over the committed state (docs/GAME_STATE_MACHINE.md
 * §3, §5). The facade answers most buzzes straight from this decision without copying the room
 * state, so junk presses (paused rooms, stale or locked windows, spam) cost O(1) and never grow it.
 *
 * Only presses for an OPEN window in an unsuspended LISTENING / STEAL phase reach the buzzer's
 * bookkeeping (idempotency ledger + rate limit, both bounded). Everything else is answered from the
 * window history without recording anything.
 */
import {
  evaluatePress,
  findOutcome,
  pressBuzzer,
  type BuzzOutcome,
  type BuzzerState,
} from '@firstbeat/buzzer-engine'
import type { ErrorCode } from '@firstbeat/shared'
import type { EngineCommand } from './contract'
import { publicPhase } from './context'
import type { EngineState } from './model'
import { findPlayer } from './players'
import { COMMAND_PHASES } from './transitions'

export interface Rejection {
  code: ErrorCode
  message?: string
}

type BuzzCommand = Extract<EngineCommand, { type: 'BUZZ' }>
export type AcceptedBuzz = Extract<BuzzOutcome, { accepted: true }>

export type BuzzDecision =
  /** Refused; nothing to record. */
  | { kind: 'reject'; rejection: Rejection }
  /** Idempotent retry of a buzz that won its window: acknowledged again, no change. */
  | { kind: 'won'; winnerId: string }
  /** Refused, but the buzzer's bounded bookkeeping (ledger / rate limit) changes: not observable. */
  | { kind: 'record'; buzzer: BuzzerState; rejection: Rejection }
  /** The buzz wins the open window. */
  | { kind: 'accept'; buzzer: BuzzerState; outcome: AcceptedBuzz }

function rejection(code: ErrorCode, message?: string): Rejection {
  return message == null ? { code } : { code, message }
}

/** Maps a buzzer outcome to the command error (§3). A stale window that was won reports its winner. */
export function buzzRejection(outcome: Extract<BuzzOutcome, { accepted: false }>): Rejection {
  switch (outcome.reason) {
    case 'LOCKED':
      return rejection('BUZZER_LOCKED', outcome.winnerId ? `winner:${outcome.winnerId}` : undefined)
    case 'NOT_ELIGIBLE':
      return rejection('NOT_ELIGIBLE')
    case 'RATE_LIMITED':
      return rejection('RATE_LIMITED')
    case 'STALE_WINDOW':
    case 'NO_WINDOW':
      if (outcome.winnerId) return rejection('BUZZER_LOCKED', `winner:${outcome.winnerId}`)
      return rejection('BUZZER_CLOSED', outcome.reason)
    default:
      return rejection('BUZZER_CLOSED', outcome.reason)
  }
}

function fromOutcome(outcome: BuzzOutcome): BuzzDecision {
  return outcome.accepted
    ? { kind: 'won', winnerId: outcome.winnerId }
    : { kind: 'reject', rejection: buzzRejection(outcome) }
}

/** Decides a BUZZ against `s` without modifying it. */
export function decideBuzz(s: EngineState, cmd: BuzzCommand, now: number): BuzzDecision {
  if (s.phase === 'ABORTED') return { kind: 'reject', rejection: rejection('ROOM_CLOSED') }
  const player = findPlayer(s, cmd.playerId)
  if (!player) return { kind: 'reject', rejection: rejection('PLAYER_NOT_FOUND', `Unknown player ${cmd.playerId}`) }
  const round = s.round
  // Retries of an already processed buzz get the same answer, even after the phase moved on.
  const previous = round ? findOutcome(round.buzzer, cmd.playerId, cmd.buzzId, cmd.windowId) : null
  if (previous) return fromOutcome(previous)

  const phase = publicPhase(s)
  if (!COMMAND_PHASES.BUZZ.includes(phase)) {
    return { kind: 'reject', rejection: rejection('INVALID_PHASE', `BUZZ is not allowed in ${phase}`) }
  }
  if (!round) return { kind: 'reject', rejection: rejection('INVALID_PHASE') }
  if (round.djId === cmd.playerId) return { kind: 'reject', rejection: rejection('NOT_ELIGIBLE', 'The DJ cannot buzz') }
  if (!player.connected) {
    return { kind: 'reject', rejection: rejection('NOT_ELIGIBLE', 'Disconnected players cannot buzz') }
  }

  const press = { playerId: cmd.playerId, windowId: cmd.windowId, buzzId: cmd.buzzId }
  const live =
    !s.suspension && (s.phase === 'LISTENING' || s.phase === 'STEAL') && round.buzzer.window?.status === 'open'
  if (!live) {
    // Paused / recovering / locked / between windows: answered from the window history, never recorded.
    const outcome = evaluatePress(round.buzzer, press, now)
    if (outcome.accepted) return { kind: 'reject', rejection: rejection('BUZZER_CLOSED', 'CLOSED') }
    return { kind: 'reject', rejection: buzzRejection(outcome) }
  }
  const result = pressBuzzer(round.buzzer, press, now)
  if (result.duplicate) return fromOutcome(result.outcome)
  if (!result.outcome.accepted) {
    return { kind: 'record', buzzer: result.state, rejection: buzzRejection(result.outcome) }
  }
  return { kind: 'accept', buzzer: result.state, outcome: result.outcome }
}
