/**
 * Seeded random command sequences (disconnects, pauses, faults, leaves, late reports…) checking
 * engine-wide invariants after every step:
 *  - no command or tick fails internally (every phase step is asserted against the table)
 *  - versions are monotonic; rejected commands do not bump them
 *  - the public state never contains the unrevealed track
 *  - nextDeadline() never lies in the past after a tick
 *  - the persisted state stays small (bounded buzzer bookkeeping, pruned spectators)
 */
import { describe, expect, it } from 'vitest'
import { createSeededRng, pickRandom, randomInt, type GamePhase, type Rng } from '@firstbeat/shared'
import type { EngineCommand } from '../src'
import { CLOSE_TITLE, Harness, correctAnswer } from './harness'

function randomCommand(h: Harness, rng: Rng): EngineCommand | 'tick' | 'advance' | 'restart' {
  const pub = h.pub()
  const ids = pub.players.map((p) => p.id)
  const anyId = pickRandom(rng, [...ids, 'ghost']) ?? 'ghost'
  const host = pub.hostId
  const round = pub.round
  const dj = round?.djId ?? anyId
  const track = h.engine.currentTrack()
  if (rng() < 0.5) {
    const progress = progressMove(h, rng)
    if (progress) return progress
  }
  const roll = rng()
  if (roll < 0.25) return 'advance'
  if (roll < 0.32) return 'tick'
  if (roll < 0.335) return 'restart'
  const autoReq = h.effectsOf('REQUEST_AUTO_TRACK').at(-1)
  const sugReq = h.effectsOf('REQUEST_SUGGESTIONS').at(-1)
  const options: Array<() => EngineCommand> = [
    () => ({ type: 'BUZZ', playerId: anyId, windowId: round?.buzzer.windowId ?? 'w', buzzId: h.newId() }),
    () => ({ type: 'BUZZ', playerId: anyId, windowId: round?.buzzer.windowId ?? 'w', buzzId: h.newId() }),
    () => {
      const attemptId = h.engine.hasPlayer(anyId) ? (h.priv(anyId).answer?.attemptId ?? 'x') : 'x'
      const answer = track && rng() < 0.5 ? correctAnswer(track) : { title: rng() < 0.5 ? CLOSE_TITLE : 'nope' }
      return { type: 'SUBMIT_ANSWER', playerId: anyId, attemptId, answer }
    },
    () => {
      const review = h.engine.hasPlayer(dj) ? h.priv(dj).dj?.reviews[0] : undefined
      return { type: 'REVIEW_DECISION', by: dj, reviewId: review?.reviewId ?? 'r', accept: rng() < 0.5 }
    },
    () => ({ type: 'PLAYER_CONNECTION', playerId: anyId, connected: rng() < 0.6 }),
    () => ({ type: 'PLAYER_CONNECTION', playerId: anyId, connected: true }),
    () => ({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: rng() < 0.7 }),
    () => ({ type: 'SET_PLAYBACK_CONTROLLER', by: host, participantId: pickRandom(rng, [...ids, 'tv'])! }),
    () => ({ type: 'PAUSE', by: host }),
    () => ({ type: 'RESUME', by: host }),
    () => ({ type: 'RESUME', by: host }),
    () => ({ type: 'SKIP_ROUND', by: rng() < 0.8 ? host : 'system' }),
    () => ({ type: 'SKIP_ROUND', by: 'system', requestId: autoReq?.requestId ?? 'none' }),
    () => ({
      type: 'SELECT_TRACK',
      by: autoReq?.djId ?? dj,
      roundNumber: autoReq?.roundNumber ?? 1,
      track: h.freshTracks(1)[0]!,
      requestId: autoReq?.requestId ?? 'none',
    }),
    () => ({ type: 'SPECTATOR_LEAVE', spectatorId: rng() < 0.8 ? 'tv' : `tv-${randomInt(rng, 1, 40)}` }),
    () => ({ type: 'SPECTATOR_CONNECTION', spectatorId: `tv-${randomInt(rng, 1, 40)}`, connected: rng() < 0.5 }),
    () => ({ type: 'KICK_SPECTATOR', by: rng() < 0.8 ? host : anyId, spectatorId: 'tv' }),
    () => ({ type: 'TRANSFER_HOST', by: host, playerId: anyId }),
    () => ({
      type: 'SET_SUGGESTIONS',
      roundNumber: round?.number ?? 1,
      requestId: rng() < 0.7 ? sugReq?.requestId : 'stale-request',
      tracks: h.freshTracks(randomInt(rng, 0, 3)),
      status: rng() < 0.8 ? 'ready' : 'error',
    }),
    () => {
      const candidate = pickRandom(rng, h.engine.currentSuggestions()) ?? h.freshTracks(1)[0]!
      return { type: 'SELECT_TRACK', by: dj, roundNumber: round?.number ?? 1, track: candidate }
    },
    () => {
      let effect
      try {
        effect = h.lastPlayback()
      } catch {
        return { type: 'PROVIDER_STATUS', status: 'ready' }
      }
      const statuses = ['ready', 'playing', 'error', 'paused'] as const
      return {
        type: 'PLAYBACK_REPORT',
        from: effect.target.kind === 'server' ? 'server' : effect.target.id,
        commandId: effect.request.commandId,
        roundNumber: effect.request.roundNumber,
        status: rng() < 0.8 ? (effect.request.action === 'prepare' ? 'ready' : 'playing') : pickRandom(rng, statuses)!,
      }
    },
    () => ({ type: 'PLAYER_JOIN', player: { id: h.newId(), name: 'J', avatar: { emoji: 'x', hue: 3 } } }),
    () => ({ type: 'PLAYER_LEAVE', playerId: anyId }),
    () => ({ type: 'KICK', by: host, playerId: anyId }),
    () => ({ type: 'END_GAME', by: host }),
    () => ({ type: 'PLAY_AGAIN', by: host }),
    () => ({ type: 'RETURN_TO_LOBBY', by: host }),
    () => ({ type: 'START_GAME', by: host }),
    () => ({ type: 'RECOVER_AFTER_RESTART' }),
  ]
  return pickRandom(rng, options)!()
}

/** A move that pushes the current phase forward the way real players would. */
function progressMove(h: Harness, rng: Rng): EngineCommand | 'advance' | null {
  const pub = h.pub()
  const round = pub.round
  const track = h.engine.currentTrack()
  switch (pub.phase) {
    case 'DJ_SELECTION':
    case 'TRACK_SELECTION': {
      if (!round) return null
      if (pub.phase === 'TRACK_SELECTION' && h.engine.currentSuggestions().length > 0 && rng() < 0.7) {
        return { type: 'SELECT_TRACK', by: round.djId, roundNumber: round.number, track: h.engine.currentSuggestions()[0]! }
      }
      const req = h.effectsOf('REQUEST_SUGGESTIONS').at(-1)
      return { type: 'SET_SUGGESTIONS', roundNumber: round.number, requestId: req?.requestId, tracks: h.freshTracks(2), status: 'ready' }
    }
    case 'PREPARING_PLAYBACK':
    case 'COUNTDOWN': {
      const effect = h.lastPlayback()
      return {
        type: 'PLAYBACK_REPORT',
        from: effect.target.kind === 'server' ? 'server' : effect.target.id,
        commandId: effect.request.commandId,
        roundNumber: effect.request.roundNumber,
        status: effect.request.action === 'prepare' ? 'ready' : 'playing',
      }
    }
    case 'LISTENING':
    case 'STEAL': {
      const buzzer = round?.buzzer
      const who = pickRandom(rng, buzzer?.eligiblePlayerIds ?? [])
      if (!buzzer?.windowId || !who) return 'advance'
      return { type: 'BUZZ', playerId: who, windowId: buzzer.windowId, buzzId: h.newId() }
    }
    case 'ANSWERING': {
      const who = round?.answeringPlayerId
      if (!who || !h.engine.hasPlayer(who)) return 'advance'
      const answer = h.priv(who).answer
      if (!answer) return 'advance'
      const pick = rng()
      const content = track && pick < 0.4 ? correctAnswer(track) : pick < 0.7 ? { title: CLOSE_TITLE } : { artist: 'nobody' }
      return { type: 'SUBMIT_ANSWER', playerId: who, attemptId: answer.attemptId, answer: content }
    }
    default:
      return 'advance'
  }
}

describe('randomized robustness', () => {
  for (const mode of ['demo', 'manual'] as const) {
    it(`keeps every invariant over random sequences (${mode} mode)`, () => {
      let totalSteps = 0
      const phasesSeen = new Set<GamePhase>()
      for (let seed = 1; seed <= 60; seed++) {
        const rng = createSeededRng(seed * 7919)
        const h = new Harness({
          seed,
          players: randomInt(rng, 2, 6),
          settings: {
            playbackMode: mode,
            rounds: randomInt(rng, 1, 4),
            validationMode: rng() < 0.5 ? 'dj_review' : 'automatic',
            rebuzzAfterWrong: rng() < 0.5,
          },
        })
        h.start()
        let version = h.engine.version()
        // Each individual phase step is asserted inside the engine (an illegal one throws, which
        // surfaces here as a thrown tick or an INTERNAL command result). One call may cascade
        // through several legal steps, so end states are not compared pairwise.
        h.observers.push((x) => {
          phasesSeen.add(x.phase() as GamePhase)
          expect(x.engine.version()).toBeGreaterThanOrEqual(version)
          version = x.engine.version()
          const pub = x.pub()
          const track = x.engine.currentTrack()
          if (track && pub.round && !pub.round.reveal) {
            const json = JSON.stringify(pub)
            expect(json).not.toContain(track.title)
            expect(json).not.toContain(track.providerTrackId)
          }
          expect(JSON.stringify(x.engine.snapshot()).length).toBeLessThan(60_000)
          expect(pub.spectators!.length).toBeLessThanOrEqual(8 + 5)
        })
        for (let step = 0; step < 250 && h.phase() !== 'ABORTED'; step++) {
          totalSteps++
          const action = randomCommand(h, rng)
          if (action === 'advance') {
            const deadline = h.engine.nextDeadline()
            h.now = deadline != null && rng() < 0.8 ? Math.max(h.now, deadline) : h.now + randomInt(rng, 1, 5_000)
            h.tick()
          } else if (action === 'tick') {
            h.tick()
          } else if (action === 'restart') {
            // Server restart: restore the snapshot (possibly much later) and recover.
            h.restore()
            h.now += randomInt(rng, 0, 600_000)
            expect(h.tick()).toEqual([])
            const result = h.cmd({ type: 'RECOVER_AFTER_RESTART' })
            expect(result.ok, result.ok ? '' : result.error.code).toBe(true)
          } else {
            const before = h.engine.version()
            const result = h.cmd(action)
            if (!result.ok) {
              expect(result.error.code, `${action.type}: ${result.error.message}`).not.toBe('INTERNAL')
              expect(h.engine.version()).toBe(before)
            }
          }
          const next = h.engine.nextDeadline()
          if (next != null && action !== 'tick' && action !== 'advance') {
            // A command may create an already-due deadline (e.g. grace periods); tick resolves it.
            h.tick()
          }
          const after = h.engine.nextDeadline()
          if (after != null) expect(after).toBeGreaterThan(h.now)
        }
      }
      expect(totalSteps).toBeGreaterThan(5_000)
      for (const p of ['LISTENING', 'ANSWERING', 'STEAL', 'TRACK_REVEAL', 'PAUSED', 'RECOVERING', 'GAME_COMPLETE'] as const) {
        expect(phasesSeen.has(p), p).toBe(true)
      }
    })
  }
})
