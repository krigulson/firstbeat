import type { Clock, TimerHandle } from '../../src/clock'

/**
 * Deterministic clock for tests: time only moves when `advance()` / `set()` is called, and
 * timers fire in deadline order during the advance.
 */
export class ManualClock implements Clock {
  private current: number
  private nextId = 1
  private readonly timers = new Map<number, { at: number; seq: number; callback: () => void }>()
  private seq = 0

  constructor(start = 1_800_000_000_000) {
    this.current = start
  }

  now(): number {
    return this.current
  }

  setTimer(callback: () => void, delayMs: number): TimerHandle {
    const id = this.nextId++
    this.timers.set(id, { at: this.current + Math.max(0, delayMs), seq: this.seq++, callback })
    return { id }
  }

  clearTimer(handle: TimerHandle): void {
    this.timers.delete(handle.id)
  }

  /** Earliest pending timer time, or null. */
  nextTimerAt(): number | null {
    let min: number | null = null
    for (const t of this.timers.values()) if (min === null || t.at < min) min = t.at
    return min
  }

  get pendingTimers(): number {
    return this.timers.size
  }

  /** Moves time forward by `ms`, firing every timer that becomes due (in order). */
  advance(ms: number): void {
    const target = this.current + ms
    for (;;) {
      let nextId: number | null = null
      let next: { at: number; seq: number; callback: () => void } | null = null
      for (const [id, t] of this.timers) {
        if (t.at > target) continue
        if (!next || t.at < next.at || (t.at === next.at && t.seq < next.seq)) {
          next = t
          nextId = id
        }
      }
      if (!next || nextId === null) break
      this.timers.delete(nextId)
      this.current = Math.max(this.current, next.at)
      next.callback()
    }
    this.current = target
  }

  /** Advances exactly to the next pending timer (if any) and fires it. */
  advanceToNextTimer(): boolean {
    const at = this.nextTimerAt()
    if (at === null) return false
    this.advance(Math.max(0, at - this.current))
    return true
  }
}
