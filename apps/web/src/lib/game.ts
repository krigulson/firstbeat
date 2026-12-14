/** Pure view-model helpers derived from server snapshots. */
import {
  getCategory,
  type CategoryId,
  type CriterionId,
  type PublicPlayer,
  type PublicRoomState,
} from '@firstbeat/shared'
import type { IconName } from '@/design-system/icons'

export interface RankedPlayer {
  player: PublicPlayer
  rank: number
  /** Positive = moved up this many places since the start of the round. */
  rankChange: number
  previousRank: number | null
}

/** Competition ranking (1, 2, 2, 4) by score desc, ties broken by seat for a stable order. */
export function rankPlayers(
  players: readonly PublicPlayer[],
  previousRanks: Record<string, number> = {},
): RankedPlayer[] {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.seat - b.seat)
  return sorted.map((player) => {
    const rank = 1 + sorted.filter((p) => p.score > player.score).length
    const prev = previousRanks[player.id] ?? null
    return { player, rank, previousRank: prev, rankChange: prev == null ? 0 : prev - rank }
  })
}

export function playerById(
  state: Pick<PublicRoomState, 'players'> | null,
  id: string | null | undefined,
): PublicPlayer | null {
  if (!state || !id) return null
  return state.players.find((p) => p.id === id) ?? null
}

export const CRITERION_ICONS: Record<CriterionId, IconName> = {
  title: 'music',
  artist: 'user',
  year: 'calendar',
}

const KNOWN_CATEGORY_ICONS: ReadonlySet<string> = new Set<IconName>([
  'shuffle', 'flag', 'vinyl', 'cassette', 'disc', 'mp3', 'phone', 'sparkles', 'mic', 'guitar', 'hat',
  'bolt', 'headphones', 'heart', 'snowflake', 'film', 'list',
])

export function categoryIcon(id: CategoryId): IconName {
  const icon = getCategory(id).icon
  return KNOWN_CATEGORY_ICONS.has(icon) ? (icon as IconName) : 'music'
}

export function categoryGradient(id: CategoryId): string {
  const [a, b] = getCategory(id).gradient
  return `linear-gradient(135deg, ${a}, ${b})`
}
