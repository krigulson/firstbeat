/**
 * Clock synchronization helpers (client side).
 *
 * The client keeps an estimate of `offset = serverNow - clientNow` using NTP-style samples
 * from the `clock:ping` event, and renders countdowns as `deadline - (Date.now() + offset)`.
 * The server never uses this offset for anything authoritative.
 */

export interface ClockSample {
  /** Estimated server-minus-client offset in ms. */
  offset: number
  /** Round-trip time in ms. */
  rtt: number
}

export function computeClockSample(clientSentAt: number, serverNow: number, clientReceivedAt: number): ClockSample {
  const rtt = Math.max(0, clientReceivedAt - clientSentAt)
  const offset = serverNow + rtt / 2 - clientReceivedAt
  return { offset, rtt }
}

/**
 * Combine samples: prefer low-RTT samples (they bound the error tightest), take the median
 * offset of the best half.
 */
export function estimateClockOffset(samples: readonly ClockSample[]): ClockSample | null {
  if (samples.length === 0) return null
  const sorted = [...samples].sort((a, b) => a.rtt - b.rtt)
  const best = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)))
  const offsets = best.map((s) => s.offset).sort((a, b) => a - b)
  const mid = Math.floor(offsets.length / 2)
  const offset = offsets.length % 2 === 0 ? (offsets[mid - 1]! + offsets[mid]!) / 2 : offsets[mid]!
  return { offset, rtt: best[0]!.rtt }
}

/** Milliseconds remaining until a server-time deadline, from the client's perspective. */
export function remainingMs(deadline: number | null, clientNow: number, offset: number): number {
  if (deadline == null) return 0
  return Math.max(0, deadline - (clientNow + offset))
}
