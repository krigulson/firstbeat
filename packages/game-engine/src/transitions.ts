/**
 * The explicit phase-transition table (public phases) and the phases in which each command is
 * accepted. The engine asserts every phase change against PHASE_TRANSITIONS; a violation is a bug
 * and throws. docs/GAME_STATE_MACHINE.md §2 documents the same table.
 */
import type { GamePhase } from '@firstbeat/shared'
import type { EngineCommand } from './contract'

/** Phases that belong to a running round. */
export const ROUND_PHASES = [
  'DJ_SELECTION',
  'TRACK_SELECTION',
  'PREPARING_PLAYBACK',
  'COUNTDOWN',
  'LISTENING',
  'BUZZ_LOCKED',
  'ANSWERING',
  'ANSWER_VALIDATION',
  'STEAL',
  'TRACK_REVEAL',
  'ROUND_COMPLETE',
] as const satisfies readonly GamePhase[]

export type RoundPhase = (typeof ROUND_PHASES)[number]

/** Round phases before the track is revealed (a SKIP_ROUND still makes sense). */
export const SKIPPABLE_PHASES = [
  'DJ_SELECTION',
  'TRACK_SELECTION',
  'PREPARING_PLAYBACK',
  'COUNTDOWN',
  'LISTENING',
  'BUZZ_LOCKED',
  'ANSWERING',
  'ANSWER_VALIDATION',
  'STEAL',
] as const satisfies readonly GamePhase[]

/** Phases in which the playback device is actively needed (a lost controller is a fault). */
export const PLAYBACK_CRITICAL_PHASES = ['PREPARING_PLAYBACK', 'COUNTDOWN', 'LISTENING'] as const satisfies readonly GamePhase[]

/** Phases with a clip timeline that a suspension must freeze. */
export const PLAYING_PHASES = ['COUNTDOWN', 'LISTENING', 'STEAL'] as const satisfies readonly GamePhase[]

export function isRoundPhase(phase: GamePhase): phase is RoundPhase {
  return (ROUND_PHASES as readonly GamePhase[]).includes(phase)
}

export function isOneOf<T extends GamePhase>(phase: GamePhase, phases: readonly T[]): phase is T {
  return (phases as readonly GamePhase[]).includes(phase)
}

const IN_GAME_TERMINATIONS = ['GAME_COMPLETE', 'PAUSED', 'RECOVERING', 'ABORTED'] as const

export const PHASE_TRANSITIONS: Readonly<Record<GamePhase, readonly GamePhase[]>> = {
  LOBBY: ['DJ_SELECTION', 'TRACK_SELECTION' /* Auto DJ: no DJ announcement */, 'ABORTED'],
  DJ_SELECTION: [
    'TRACK_SELECTION', // timer; also a DJ replaced before picking
    'DJ_SELECTION', // SKIP_ROUND without a track → next round
    ...IN_GAME_TERMINATIONS,
  ],
  TRACK_SELECTION: [
    'PREPARING_PLAYBACK',
    'TRACK_SELECTION', // DJ replaced (left / offline in manual mode) → selection restarts
    'DJ_SELECTION', // SKIP_ROUND without a track → next round
    ...IN_GAME_TERMINATIONS,
  ],
  PREPARING_PLAYBACK: [
    'COUNTDOWN',
    'PREPARING_PLAYBACK', // controller changed → prepare re-issued
    'TRACK_REVEAL', // skipped
    ...IN_GAME_TERMINATIONS,
  ],
  COUNTDOWN: [
    'LISTENING',
    'STEAL', // re-entry after a pause/recovery of a steal window
    'PREPARING_PLAYBACK', // controller changed → re-prepare
    'TRACK_REVEAL',
    ...IN_GAME_TERMINATIONS,
  ],
  LISTENING: ['BUZZ_LOCKED', 'TRACK_REVEAL', 'PREPARING_PLAYBACK', ...IN_GAME_TERMINATIONS],
  BUZZ_LOCKED: [
    'ANSWERING',
    'ANSWER_VALIDATION', // answering player left → empty submission
    'TRACK_REVEAL',
    ...IN_GAME_TERMINATIONS,
  ],
  ANSWERING: ['ANSWER_VALIDATION', 'TRACK_REVEAL', ...IN_GAME_TERMINATIONS],
  ANSWER_VALIDATION: ['STEAL', 'TRACK_REVEAL', ...IN_GAME_TERMINATIONS],
  STEAL: ['BUZZ_LOCKED', 'TRACK_REVEAL', ...IN_GAME_TERMINATIONS],
  TRACK_REVEAL: ['ROUND_COMPLETE', ...IN_GAME_TERMINATIONS],
  ROUND_COMPLETE: ['DJ_SELECTION', 'TRACK_SELECTION' /* Auto DJ */, ...IN_GAME_TERMINATIONS],
  GAME_COMPLETE: ['DJ_SELECTION', 'TRACK_SELECTION' /* Auto DJ */, 'LOBBY', 'ABORTED'],
  PAUSED: [...ROUND_PHASES, 'RECOVERING', 'GAME_COMPLETE', 'ABORTED'],
  RECOVERING: [...ROUND_PHASES, 'GAME_COMPLETE', 'ABORTED'],
  ABORTED: [],
}

export function canTransition(from: GamePhase, to: GamePhase): boolean {
  return PHASE_TRANSITIONS[from].includes(to)
}

export function assertTransition(from: GamePhase, to: GamePhase): void {
  if (!canTransition(from, to)) throw new Error(`Illegal phase transition ${from} → ${to}`)
}

export type CommandType = EngineCommand['type']

const ACTIVE: readonly GamePhase[] = ['LOBBY', ...ROUND_PHASES, 'GAME_COMPLETE', 'PAUSED', 'RECOVERING']
const IN_GAME: readonly GamePhase[] = [...ROUND_PHASES, 'PAUSED', 'RECOVERING']

/**
 * Public phases in which a command is accepted (else INVALID_PHASE). Finer conditions (e.g. the
 * underlying phase while PAUSED) are checked by the handlers. Every command is rejected with
 * ROOM_CLOSED once the room is ABORTED.
 */
export const COMMAND_PHASES: Readonly<Record<CommandType, readonly GamePhase[]>> = {
  PLAYER_JOIN: ACTIVE,
  PLAYER_LEAVE: ACTIVE,
  PLAYER_CONNECTION: ACTIVE,
  PLAYER_UPDATE_PROFILE: ACTIVE,
  PLAYER_LATENCY: ACTIVE,
  SPECTATOR_CONNECTION: ACTIVE,
  SPECTATOR_LEAVE: ACTIVE,
  KICK_SPECTATOR: ACTIVE,
  KICK: ACTIVE,
  TRANSFER_HOST: ACTIVE,
  UPDATE_SETTINGS: ['LOBBY', 'GAME_COMPLETE'],
  UPDATE_LIVE_SETTINGS: IN_GAME,
  VOTE_ANSWER: ['TRACK_REVEAL'],
  SET_TRACK_FACT: [...ROUND_PHASES, 'PAUSED', 'RECOVERING'],
  SET_ANSWER_OPTIONS: [...ROUND_PHASES, 'PAUSED', 'RECOVERING'],
  DISPUTE_ANSWER: ['TRACK_REVEAL'],
  SET_PLAYBACK_CONTROLLER: ACTIVE,
  PROVIDER_STATUS: ACTIVE,
  START_GAME: ['LOBBY'],
  PAUSE: ROUND_PHASES,
  RESUME: ['PAUSED', 'RECOVERING'],
  SKIP_ROUND: [...SKIPPABLE_PHASES, 'PAUSED', 'RECOVERING'],
  END_GAME: IN_GAME,
  PLAY_AGAIN: ['GAME_COMPLETE'],
  RETURN_TO_LOBBY: ['GAME_COMPLETE'],
  SET_SUGGESTIONS: ['DJ_SELECTION', 'TRACK_SELECTION', 'PAUSED', 'RECOVERING'],
  // While suspended only the server's reply to REQUEST_AUTO_TRACK (with requestId) is accepted:
  // it is stored and applied on resume. The DJ's own pick needs a running TRACK_SELECTION.
  SELECT_TRACK: ['TRACK_SELECTION', 'PAUSED', 'RECOVERING'],
  // Late buzzes must learn the winner, so BUZZ is answered in every in-game phase; only an open
  // window in an unsuspended LISTENING / STEAL reaches the buzzer's bookkeeping (buzz.ts).
  BUZZ: IN_GAME,
  SUBMIT_ANSWER: ['ANSWERING'],
  REVIEW_DECISION: ['ANSWER_VALIDATION'],
  PLAYBACK_REPORT: IN_GAME,
  RECOVER_AFTER_RESTART: ACTIVE,
}
