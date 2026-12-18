import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { TimingConfig } from '@firstbeat/shared'
import { RATE_LIMITS, TIMING } from '@firstbeat/shared'
import { invalidTrustProxyEntries, type TrustProxySetting } from './security/client-ip'

export type Env = Readonly<Record<string, string | undefined>>

/**
 * Shortened phase timers for automated end-to-end tests (FIRSTBEAT_FAST_TIMERS=1).
 * Clip length and answer time keep coming from the room settings.
 */
export const FAST_TIMING: Partial<TimingConfig> = {
  djAnnounceMs: 600,
  countdownMs: 1_500,
  buzzLockedMs: 500,
  answerResultMs: 800,
  trackRevealMs: 2_000,
  roundCompleteMs: 1_000,
}

/** Concurrently open rooms created from one client IP (IPv6: one /64). */
export const DEFAULT_MAX_ROOMS_PER_IP = 5
/** Concurrently open Socket.IO connections from one client IP (IPv6: one /64). */
export const DEFAULT_MAX_SOCKETS_PER_IP = 40
/** Failed room-code lookups per minute, server-wide, before lookups are paused for everyone. */
export const DEFAULT_FAILED_LOOKUPS_PER_MINUTE = 60
/** A room that never had a socket attached is closed after this long. */
export const UNCLAIMED_ROOM_TTL_MS = 2 * 60_000

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const

const booleanFlag = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) => v === '1' || v === 'true' || v === 'yes' || v === 'on')

const originList = z
  .string()
  .transform((v) =>
    v
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter((o) => o.length > 0),
  )
  .pipe(z.array(z.url()).min(1))

/**
 * TRUST_PROXY: `false`, a hop count, or a comma-separated list of proxy addresses / CIDRs / named
 * ranges (loopback, linklocal, uniquelocal). `true` is rejected: trusting every hop lets any client
 * spoof its IP with X-Forwarded-For and escape every per-IP limit.
 */
const trustProxy = z
  .string()
  .trim()
  .transform((v, ctx): TrustProxySetting => {
    const lower = v.toLowerCase()
    if (lower === 'false' || lower === '0' || lower === '') return false
    if (lower === 'true' || lower === 'yes' || lower === 'on') {
      ctx.addIssue({
        code: 'custom',
        message:
          'TRUST_PROXY=true is not allowed: it trusts X-Forwarded-For from any client, so anyone could spoof their IP. ' +
          'Use the number of proxy hops in front of the server (e.g. 1) or the proxy addresses/CIDRs (e.g. 10.0.0.0/8, loopback).',
      })
      return z.NEVER
    }
    if (/^\d+$/.test(v)) return Number(v)
    const entries = v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const invalid = invalidTrustProxyEntries(entries)
    if (invalid.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: `TRUST_PROXY has invalid entries (${invalid.join(', ')}): use a hop count or IP addresses/CIDRs (or loopback, linklocal, uniquelocal).`,
      })
      return z.NEVER
    }
    return entries
  })

/** MusicBrainz asks for an identifying User-Agent; no personal contact details by default. */
export const DEFAULT_MUSICBRAINZ_USER_AGENT = 'FIRSTBEAT/0.1 ( private hobby project )'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(3001),
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  WEB_ORIGIN: originList.default(['http://localhost:5173']),
  PUBLIC_URL: z.url().optional(),
  DATABASE_URL: z.string().trim().min(1).optional(),
  LOG_LEVEL: z.enum(LOG_LEVELS).optional(),
  WEB_DIST_DIR: z.string().trim().min(1).optional(),
  FIRSTBEAT_FAST_TIMERS: booleanFlag.default(false),
  TRUST_PROXY: trustProxy.default(false),
  MAX_ROOMS: z.coerce.number().int().min(1).max(100_000).default(500),
  MAX_ROOMS_PER_IP: z.coerce.number().int().min(1).max(100_000).default(DEFAULT_MAX_ROOMS_PER_IP),
  MAX_SOCKETS_PER_IP: z.coerce.number().int().min(1).max(100_000).default(DEFAULT_MAX_SOCKETS_PER_IP),
  RATE_LIMIT_ROOM_ENTRY_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(RATE_LIMITS.joinPerMinute),
  RATE_LIMIT_FAILED_LOOKUPS_PER_MINUTE: z.coerce
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .default(DEFAULT_FAILED_LOOKUPS_PER_MINUTE),
  MUSICBRAINZ_ENABLED: booleanFlag.default(true),
  /** Song facts from Wikipedia at the reveal (D-024; off in tests). */
  FACTS_ENABLED: booleanFlag.optional(),
  /** "Show on TV" for LG webOS TVs on the home network (off in tests). */
  TV_CONTROL_ENABLED: booleanFlag.optional(),
  /** Where local state lives (paired TVs). Default ~/.firstbeat — outside the repository. */
  FIRSTBEAT_DATA_DIR: z.string().trim().min(1).optional(),
  MUSICBRAINZ_USER_AGENT: z.string().trim().min(3).max(200).default(DEFAULT_MUSICBRAINZ_USER_AGENT),
})

export interface ServerConfig {
  nodeEnv: 'development' | 'production' | 'test'
  port: number
  host: string
  /** Allowed browser origins for CORS and Socket.IO. */
  webOrigins: string[]
  /** Public base URL of the web app (join links, OAuth redirects back to the app). */
  publicUrl: string | null
  databaseUrl: string | null
  logLevel: (typeof LOG_LEVELS)[number]
  /** Built SPA to serve (production). Null → API only. */
  webDistDir: string | null
  fastTimers: boolean
  /** Engine timing overrides (fast timers, or tests). */
  timing: Partial<TimingConfig> | undefined
  trustProxy: TrustProxySetting
  maxRooms: number
  /** Concurrently open rooms created per client IP (IPv6 /64). */
  maxRoomsPerIp: number
  /** Concurrent sockets per client IP (IPv6 /64). */
  maxSocketsPerIp: number
  /** Room create/join/spectate attempts per IP per minute. */
  roomEntryPerMinute: number
  /** Server-wide failed room-code lookups per minute before lookups pause (anti code guessing). */
  failedLookupsPerMinute: number
  emptyRoomTtlMs: number
  /** TTL for rooms that never had a socket attached. */
  unclaimedRoomTtlMs: number
  /**
   * Original release years from MusicBrainz for tracks whose provider only knows an album date
   * (Spotify). Sends only song title + artist to musicbrainz.org.
   */
  musicBrainz: { enabled: boolean; userAgent: string }
  /** Song / artist facts from Wikipedia summaries for the reveal. Sends only title + artist. */
  facts: { enabled: boolean; userAgent: string }
  /** LG webOS "show on TV"; pairing keys are stored in `pairingFile` (mode 0600). */
  tvControl: { enabled: boolean; pairingFile: string }
  /** Where the server's Spotify account tokens are kept (mode 0600); null = memory only (tests). */
  spotifyTokenFile: string | null
  /** SPOTIFY_* variables, parsed by `@firstbeat/provider-spotify` (loadSpotifyConfig). */
  spotifyEnv: Env
}

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n  ${issues.join('\n  ')}`)
    this.name = 'ConfigError'
  }
}

/** Default location of the built web app relative to this module (src/ or dist/). */
function defaultWebDistDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const candidate of [resolve(here, '../../web/dist'), resolve(here, '../../../apps/web/dist')]) {
    if (existsSync(resolve(candidate, 'index.html'))) return candidate
  }
  return null
}

export function loadConfig(env: Env = process.env): ServerConfig {
  // Treat empty variables (e.g. `DATABASE_URL=`) as unset.
  const cleaned: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v.trim() !== '') cleaned[k] = v
  const parsed = envSchema.safeParse(cleaned)
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.') || '(env)'}: ${i.message}`))
  }
  const e = parsed.data
  const webDistDir = e.WEB_DIST_DIR ? resolve(e.WEB_DIST_DIR) : defaultWebDistDir()
  const dataDir = e.FIRSTBEAT_DATA_DIR ? resolve(e.FIRSTBEAT_DATA_DIR) : join(homedir(), '.firstbeat')
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    host: e.HOST,
    webOrigins: e.WEB_ORIGIN,
    publicUrl: e.PUBLIC_URL ? e.PUBLIC_URL.replace(/\/+$/, '') : null,
    databaseUrl: e.DATABASE_URL ?? null,
    logLevel: e.LOG_LEVEL ?? (e.NODE_ENV === 'test' ? 'silent' : 'info'),
    webDistDir: webDistDir && existsSync(resolve(webDistDir, 'index.html')) ? webDistDir : null,
    fastTimers: e.FIRSTBEAT_FAST_TIMERS,
    timing: e.FIRSTBEAT_FAST_TIMERS ? { ...FAST_TIMING } : undefined,
    trustProxy: e.TRUST_PROXY,
    maxRooms: e.MAX_ROOMS,
    maxRoomsPerIp: e.MAX_ROOMS_PER_IP,
    maxSocketsPerIp: e.MAX_SOCKETS_PER_IP,
    roomEntryPerMinute: e.RATE_LIMIT_ROOM_ENTRY_PER_MINUTE,
    failedLookupsPerMinute: e.RATE_LIMIT_FAILED_LOOKUPS_PER_MINUTE,
    emptyRoomTtlMs: TIMING.emptyRoomTtlMs,
    unclaimedRoomTtlMs: UNCLAIMED_ROOM_TTL_MS,
    musicBrainz: { enabled: e.MUSICBRAINZ_ENABLED, userAgent: e.MUSICBRAINZ_USER_AGENT },
    facts: { enabled: e.FACTS_ENABLED ?? e.NODE_ENV !== 'test', userAgent: e.MUSICBRAINZ_USER_AGENT },
    tvControl: {
      enabled: e.TV_CONTROL_ENABLED ?? e.NODE_ENV !== 'test',
      pairingFile: join(dataDir, 'tvs.json'),
    },
    spotifyTokenFile: e.NODE_ENV === 'test' ? null : join(dataDir, 'spotify.json'),
    spotifyEnv: Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('SPOTIFY_'))),
  }
}
