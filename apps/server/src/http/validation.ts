import type { FastifyRequest } from 'fastify'
import type { z } from 'zod'
import { AppError } from '../errors'
import type { Session, SessionStore } from '../sessions/session-store'

/** Parses an untrusted value with a zod schema or throws INVALID_PAYLOAD. */
export function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw new AppError('INVALID_PAYLOAD')
  return result.data
}

/** Extracts `Authorization: Bearer <token>` and resolves the session, or throws UNAUTHORIZED. */
export function requireBearerSession(request: FastifyRequest, sessions: SessionStore): Session {
  const header = request.headers.authorization
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header) : null
  const session = match ? sessions.resolve(match[1]) : null
  if (!session) throw new AppError('UNAUTHORIZED')
  return session
}
