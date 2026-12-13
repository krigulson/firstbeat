import { extname } from 'node:path'
import fastifyStatic from '@fastify/static'
import type { FastifyInstance } from 'fastify'
import { stripQuery } from '../logger'

const IMMUTABLE = 'public, max-age=31536000, immutable'
const NO_CACHE = 'no-cache'

/** True for requests the SPA router should handle (not API, not Socket.IO, not a file). */
export function isSpaRoute(method: string, url: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  const path = stripQuery(url) ?? '/'
  if (path === '/api' || path.startsWith('/api/')) return false
  if (path.startsWith('/socket.io')) return false
  return extname(path) === ''
}

/** Serves the built web app with long-lived caching for hashed assets. */
export async function registerStaticFiles(app: FastifyInstance, webDistDir: string): Promise<void> {
  await app.register(fastifyStatic, {
    root: webDistDir,
    wildcard: true,
    index: ['index.html'],
    cacheControl: false,
    etag: true,
    lastModified: true,
    setHeaders: (reply, filePath) => {
      const normalized = filePath.replaceAll('\\', '/')
      reply.header('Cache-Control', normalized.includes('/assets/') ? IMMUTABLE : NO_CACHE)
    },
  })
}
