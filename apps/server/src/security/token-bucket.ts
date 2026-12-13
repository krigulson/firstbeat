/**
 * Classic token bucket. `capacity` tokens refill continuously over `intervalMs`.
 * Time is passed in so the bucket is deterministic in tests.
 */
export class TokenBucket {
  private tokens: number
  private last: number

  constructor(
    private readonly capacity: number,
    private readonly intervalMs: number,
    now: number,
  ) {
    this.tokens = capacity
    this.last = now
  }

  /** Consumes one token if available. */
  take(now: number): boolean {
    this.refill(now)
    if (this.tokens >= 1) {
      this.tokens -= 1
      return true
    }
    return false
  }

  private refill(now: number): void {
    const elapsed = Math.max(0, now - this.last)
    this.last = now
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed * this.capacity) / this.intervalMs)
  }
}

/** Monotonic milliseconds for rate limiting (independent of the game clock). */
export function monotonicMs(): number {
  return performance.now()
}
