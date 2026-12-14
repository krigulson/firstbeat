import { BlockList, isIP } from 'node:net'

/**
 * TRUST_PROXY setting: `false`, a hop count, or a list of trusted proxy addresses / CIDRs / named
 * ranges (`loopback`, `linklocal`, `uniquelocal`). `true` (trust every hop) is deliberately not
 * representable: it would let any client choose its own IP via X-Forwarded-For.
 */
export type TrustProxySetting = false | number | string[]

/** proxy-addr compatible trust function: is the address at `hop` (0 = socket peer) a trusted proxy? */
export type TrustProxyFn = (address: string, hop: number) => boolean

const NAMED_RANGES: Readonly<Record<string, readonly string[]>> = {
  loopback: ['127.0.0.1/8', '::1/128'],
  linklocal: ['169.254.0.0/16', 'fe80::/10'],
  uniquelocal: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
}

/** Returns the entries of a TRUST_PROXY list that are not an IP, a CIDR or a named range. */
export function invalidTrustProxyEntries(entries: readonly string[]): string[] {
  return entries.filter((entry) => !addToBlockList(new BlockList(), entry))
}

function addToBlockList(list: BlockList, entry: string): boolean {
  const named = NAMED_RANGES[entry.toLowerCase()]
  if (named) return named.every((range) => addToBlockList(list, range))
  const [address, prefix, ...rest] = entry.split('/')
  if (!address || rest.length > 0) return false
  const family = isIP(address)
  if (family === 0) return false
  const type = family === 4 ? 'ipv4' : 'ipv6'
  if (prefix === undefined) {
    list.addAddress(address, type)
    return true
  }
  if (!/^\d{1,3}$/.test(prefix)) return false
  const bits = Number(prefix)
  if (bits > (family === 4 ? 32 : 128)) return false
  list.addSubnet(address, bits, type)
  return true
}

/** Compiles the setting into one trust function, used for both HTTP (Fastify) and Socket.IO. */
export function compileTrustProxy(setting: TrustProxySetting): TrustProxyFn {
  if (setting === false) return () => false
  if (typeof setting === 'number') return (_address, hop) => hop < setting
  const list = new BlockList()
  for (const entry of setting) {
    if (!addToBlockList(list, entry)) throw new Error(`invalid trusted proxy entry: ${entry}`)
  }
  return (address) => {
    const bare = stripZone(address)
    const family = isIP(bare)
    if (family === 0) return false
    return list.check(bare, family === 4 ? 'ipv4' : 'ipv6')
  }
}

/**
 * The client address for a connection, with the same semantics as proxy-addr (which Fastify uses
 * for `request.ip`): walk from the socket peer through X-Forwarded-For (right to left) while each
 * hop is a trusted proxy.
 */
export function clientAddress(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
  trust: TrustProxyFn,
): string {
  const header = Array.isArray(forwardedFor) ? forwardedFor.join(',') : (forwardedFor ?? '')
  const forwarded = header
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .reverse()
  const addrs = [remoteAddress ?? '', ...forwarded]
  for (let i = 0; i < addrs.length - 1; i++) {
    if (!trust(addrs[i]!, i)) return addrs[i]!
  }
  return addrs[addrs.length - 1]!
}

/**
 * Key for per-client limits. IPv4 addresses (also IPv4-mapped IPv6) are used as they are; IPv6
 * clients are grouped by their /64 prefix, because one subscriber typically controls a whole /64
 * and could otherwise rotate addresses to get fresh budgets.
 */
export function clientKey(ip: string): string {
  const bare = stripZone(ip.trim())
  const family = isIP(bare)
  if (family === 4) return bare
  if (family !== 6) return bare
  const groups = expandIPv6(bare)
  if (!groups) return bare.toLowerCase()
  // IPv4-mapped (::ffff:a.b.c.d) → the IPv4 address.
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return `${groups[6]! >> 8}.${groups[6]! & 0xff}.${groups[7]! >> 8}.${groups[7]! & 0xff}`
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`
}

function stripZone(address: string): string {
  const i = address.indexOf('%')
  return i === -1 ? address : address.slice(0, i)
}

/** Eight 16-bit groups of a valid IPv6 address (handles `::` and a trailing dotted IPv4). */
function expandIPv6(address: string): number[] | null {
  let text = address.toLowerCase()
  const tail: number[] = []
  const lastColon = text.lastIndexOf(':')
  const maybeV4 = text.slice(lastColon + 1)
  if (maybeV4.includes('.')) {
    if (isIP(maybeV4) !== 4) return null
    const [a, b, c, d] = maybeV4.split('.').map(Number) as [number, number, number, number]
    tail.push((a << 8) | b, (c << 8) | d)
    // Keep a trailing `::` (e.g. `64:ff9b::1.2.3.4`), drop a single trailing `:` (`::ffff:1.2.3.4`).
    text = text.slice(0, lastColon + 1)
    if (!text.endsWith('::')) text = text.slice(0, -1)
  }
  const parse = (part: string): number[] => (part === '' ? [] : part.split(':').map((h) => parseInt(h, 16)))
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = parse(halves[0] ?? '')
  const rest = halves.length === 2 ? parse(halves[1] ?? '') : []
  const known = head.length + rest.length + tail.length
  const groups =
    halves.length === 2 ? [...head, ...new Array<number>(8 - known).fill(0), ...rest, ...tail] : [...head, ...tail]
  if (groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null
  return groups
}
