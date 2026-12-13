/** Membership, connection and host helpers. */
import { rankScores } from '@firstbeat/scoring-engine'
import type { Ctx } from './context'
import { emitEvent, fail } from './context'
import type { EngineState, PlayerRecord } from './model'

export function findPlayer(s: EngineState, id: string): PlayerRecord | undefined {
  return s.players.find((p) => p.id === id)
}

export function requirePlayer(s: EngineState, id: string): PlayerRecord {
  return findPlayer(s, id) ?? fail('PLAYER_NOT_FOUND', `Unknown player ${id}`)
}

export function requireHost(s: EngineState, by: string): PlayerRecord {
  const player = requirePlayer(s, by)
  if (s.hostId !== by) fail('NOT_HOST')
  return player
}

export function playersBySeat(s: EngineState): PlayerRecord[] {
  return [...s.players].sort((a, b) => a.seat - b.seat)
}

export function connectedPlayers(s: EngineState): PlayerRecord[] {
  return playersBySeat(s).filter((p) => p.connected)
}

export function isPlayerConnected(s: EngineState, id: string): boolean {
  return findPlayer(s, id)?.connected ?? false
}

/** Whether a participant (player or spectator) id is currently connected. */
export function isParticipantConnected(s: EngineState, id: string): boolean {
  const player = findPlayer(s, id)
  if (player) return player.connected
  return s.spectators.find((sp) => sp.id === id)?.connected ?? false
}

export function participantExists(s: EngineState, id: string): boolean {
  return !!findPlayer(s, id) || s.spectators.some((sp) => sp.id === id)
}

/** Lowest-seat connected player (excluding `exclude`), else the lowest-seat player, else null. */
export function hostCandidate(s: EngineState, exclude: string | null): PlayerRecord | null {
  const others = playersBySeat(s).filter((p) => p.id !== exclude)
  return others.find((p) => p.connected) ?? others[0] ?? null
}

export function setHost(ctx: Ctx, playerId: string): void {
  if (ctx.s.hostId === playerId) return
  ctx.s.hostId = playerId
  emitEvent(ctx, { type: 'host_changed', playerId })
}

/** Competition ranks of the current scores. */
export function currentRanks(s: EngineState): Record<string, number> {
  const ranking = rankScores(s.players.map((p) => ({ playerId: p.id, score: p.score, seat: p.seat })))
  const out: Record<string, number> = {}
  for (const entry of ranking) out[entry.playerId] = entry.rank
  return out
}
