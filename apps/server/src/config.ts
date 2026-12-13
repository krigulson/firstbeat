import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { TimingConfig } from '@firstbeat/shared'
import { RATE_LIMITS, TIMING } from '@firstbeat/shared'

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

/** TRUST_PROXY: true/false, a hop count, or a comma-separated list of addresses/CIDRs. */
const trustProxy = z
  .string()
  .trim()
  .transform((v): boolean | number | string[] => {
    const lower = v.toLowerCase()
    if (lower === 'true' || lower === '1') return true
    if (lower === 'false' || lower === '0' || lower === '') return false
    if (/^\d+$/.test(v)) return Number(v)
    return v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  })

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
  RATE_LIMIT_ROOM_ENTRY_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(RATE_LIMITS.joinPerMinute),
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
  trustProxy: boolean | number | string[]
  maxRooms: number
  /** Room create/join/spectate attempts per IP per minute. */
  roomEntryPerMinute: number
  emptyRoomTtlMs: number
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
    roomEntryPerMinute: e.RATE_LIMIT_ROOM_ENTRY_PER_MINUTE,
    emptyRoomTtlMs: TIMING.emptyRoomTtlMs,
    spotifyEnv: Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('SPOTIFY_'))),
  }
}
