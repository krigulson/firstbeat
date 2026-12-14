/**
 * Defensive localStorage access: private mode, quota errors or disabled storage must never
 * break the game — persistence is best effort.
 */
export function readJson<T>(key: string, guard: (value: unknown) => value is T): T | null {
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    return guard(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or unavailable — ignore (best effort).
  }
}

export function removeKey(key: string): void {
  try {
    globalThis.localStorage?.removeItem(key)
  } catch {
    // ignore
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
