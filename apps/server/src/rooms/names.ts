import { PLAYER_NAME_MAX_LENGTH } from '@firstbeat/shared'

/** Truncates to at most `maxUnits` UTF-16 code units without splitting a surrogate pair. */
function truncateUnits(value: string, maxUnits: number): string {
  let out = ''
  for (const ch of value) {
    if (out.length + ch.length > maxUnits) break
    out += ch
  }
  return out
}

/**
 * Returns `name`, or `name 2`, `name 3`… if another player already uses it
 * (case-insensitive). The result always fits PLAYER_NAME_MAX_LENGTH.
 */
export function uniquePlayerName(name: string, takenNames: readonly string[]): string {
  const taken = new Set(takenNames.map((n) => n.toLocaleLowerCase()))
  if (!taken.has(name.toLocaleLowerCase())) return name
  for (let n = 2; n < 1000; n++) {
    const suffix = ` ${n}`
    const base = truncateUnits(name, PLAYER_NAME_MAX_LENGTH - suffix.length).trimEnd()
    const candidate = `${base}${suffix}`
    if (!taken.has(candidate.toLocaleLowerCase())) return candidate
  }
  return name
}
