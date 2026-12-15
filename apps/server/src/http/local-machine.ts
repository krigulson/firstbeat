import { networkInterfaces } from 'node:os'

/** IPv4-mapped IPv6 ("::ffff:192.168.1.5") → "192.168.1.5". */
function plain(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip
}

/** Every address of this machine (loopback included). */
export function localAddresses(): Set<string> {
  const out = new Set<string>(['127.0.0.1', '::1'])
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) out.add(plain(a.address))
  }
  return out
}

/** True when a request comes from the computer this server runs on (any of its own addresses). */
export function isServerMachine(ip: string): boolean {
  const p = plain(ip)
  return p.startsWith('127.') || localAddresses().has(p)
}

function isPrivateIpv4(ip: string): boolean {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
}

/**
 * Addresses other devices on the home network can use to reach this server, e.g.
 * "http://192.168.3.65:3001". Private LAN addresses first. Used for join links and QR codes when the
 * host's own browser shows the game on localhost.
 */
export function lanOrigins(port: number): string[] {
  const ips: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && !ips.includes(a.address)) ips.push(a.address)
    }
  }
  ips.sort((a, b) => Number(isPrivateIpv4(b)) - Number(isPrivateIpv4(a)))
  return ips.map((ip) => `http://${ip}:${port}`)
}
