import { pino, type Logger, type LoggerOptions } from 'pino'
import type { ServerConfig } from './config'

/**
 * Paths that may carry bearer tokens, OAuth codes or cookies. Tokens must never reach logs.
 * Request URLs are logged without their query string (OAuth callbacks carry `code`/`state`).
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'token',
  'resumeToken',
  'auth',
  'handshake.auth',
  '*.token',
  '*.resumeToken',
  '*.auth',
  '*.handshake.auth',
  '*.authorization',
  '*.codeVerifier',
  '*.accessToken',
  '*.refreshToken',
]

export function stripQuery(url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  const i = url.indexOf('?')
  return i === -1 ? url : url.slice(0, i)
}

interface SerializableRequest {
  method?: string
  url?: string
  ip?: string
  id?: string
}

interface SerializableReply {
  statusCode?: number
}

export function createLogger(config: Pick<ServerConfig, 'logLevel' | 'nodeEnv'>): Logger {
  const options: LoggerOptions = {
    level: config.logLevel,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    serializers: {
      req: (req: SerializableRequest) => ({ method: req.method, url: stripQuery(req.url), ip: req.ip }),
      res: (res: SerializableReply) => ({ statusCode: res.statusCode }),
      err: pino.stdSerializers.err,
    },
  }
  if (config.nodeEnv === 'development' && process.env['LOG_PRETTY'] !== 'false') {
    try {
      return pino({ ...options, transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss.l' } } })
    } catch {
      // pino-pretty is a dev dependency; fall back to JSON logs when it is not installed.
    }
  }
  return pino(options)
}
