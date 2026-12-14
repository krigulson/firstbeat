/**
 * Server-wide brake on room-code guessing. Per-IP budgets alone do not stop guessing spread over
 * many addresses, so failed lookups are also counted globally in a sliding window: once `limit`
 * failures happened within `windowMs`, every code lookup (valid or not) is refused for
 * `lockoutMs` — an attacker then cannot tell valid codes from invalid ones at all.
 *
 * Trade-off (documented): while engaged, new joins by code are refused for everyone; members
 * resuming with their session token are not affected.
 */
export class FailedLookupThrottle {
  /** Timestamps of recent failures (oldest first), at most `limit` entries. */
  private readonly failures: number[] = []
  private lockedUntil = -Infinity

  constructor(
    private readonly limit: number,
    private readonly now: () => number,
    private readonly windowMs = 60_000,
    private readonly lockoutMs = 30_000,
  ) {}

  /** True while lookups are paused. */
  isLocked(): boolean {
    return this.now() < this.lockedUntil
  }

  recordFailure(): void {
    const now = this.now()
    const cutoff = now - this.windowMs
    while (this.failures.length > 0 && this.failures[0]! <= cutoff) this.failures.shift()
    this.failures.push(now)
    if (this.failures.length > this.limit) this.failures.shift()
    if (this.failures.length >= this.limit) this.lockedUntil = Math.max(this.lockedUntil, now + this.lockoutMs)
  }
}
