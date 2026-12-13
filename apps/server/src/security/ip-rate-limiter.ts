import { TokenBucket, monotonicMs } from './token-bucket'

/** Upper bound of tracked client keys before idle buckets are pruned. */
const MAX_KEYS = 10_000

/**
 * Per-key (client IP) token bucket shared by several routes, e.g. room create + join +
 * spectate. In-memory: suitable for a single server instance.
 */
export class KeyedRateLimiter {
  private readonly buckets = new Map<string, { bucket: TokenBucket; lastSeen: number }>()

  constructor(
    private readonly capacity: number,
    private readonly intervalMs: number,
    private readonly now: () => number = monotonicMs,
  ) {}

  take(key: string): boolean {
    const now = this.now()
    let entry = this.buckets.get(key)
    if (!entry) {
      if (this.buckets.size >= MAX_KEYS) this.prune(now)
      entry = { bucket: new TokenBucket(this.capacity, this.intervalMs, now), lastSeen: now }
      this.buckets.set(key, entry)
    }
    entry.lastSeen = now
    return entry.bucket.take(now)
  }

  /** Drops buckets idle for a full interval (they would be full again anyway). */
  private prune(now: number): void {
    for (const [key, entry] of this.buckets) {
      if (now - entry.lastSeen >= this.intervalMs) this.buckets.delete(key)
    }
    if (this.buckets.size >= MAX_KEYS) {
      // Still saturated: evict the oldest half (Map preserves insertion order).
      let n = Math.floor(this.buckets.size / 2)
      for (const key of this.buckets.keys()) {
        if (n-- <= 0) break
        this.buckets.delete(key)
      }
    }
  }
}
