/**
 * Injectable time source for game logic. Room timers and every `now` passed to the engine go
 * through a Clock so tests can drive time deterministically (see test/helpers/manual-clock.ts).
 */
export interface TimerHandle {
  readonly id: number
}

export interface Clock {
  /** Server epoch milliseconds. */
  now(): number
  setTimer(callback: () => void, delayMs: number): TimerHandle
  clearTimer(handle: TimerHandle): void
}

/** Node's setTimeout caps delays at 2^31-1 ms; longer waits are re-armed in chunks. */
const MAX_TIMEOUT_MS = 2_147_483_647

export class SystemClock implements Clock {
  private nextId = 1
  private readonly timers = new Map<number, NodeJS.Timeout>()

  now(): number {
    return Date.now()
  }

  setTimer(callback: () => void, delayMs: number): TimerHandle {
    const id = this.nextId++
    const delay = Math.min(Math.max(0, delayMs), MAX_TIMEOUT_MS)
    const timeout = setTimeout(() => {
      this.timers.delete(id)
      callback()
    }, delay)
    timeout.unref?.()
    this.timers.set(id, timeout)
    return { id }
  }

  clearTimer(handle: TimerHandle): void {
    const timeout = this.timers.get(handle.id)
    if (timeout) {
      clearTimeout(timeout)
      this.timers.delete(handle.id)
    }
  }
}
