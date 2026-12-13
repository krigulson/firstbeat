import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildServer } from './app'
import { ConfigError, loadConfig } from './config'
import { createLogger } from './logger'

/**
 * Loads the first `.env` found (cwd, then the monorepo root when started from apps/server).
 * Variables already present in the environment always win.
 */
function loadDotEnv(): void {
  for (const candidate of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
    if (!existsSync(candidate)) continue
    const before = { ...process.env }
    process.loadEnvFile(candidate)
    for (const [key, value] of Object.entries(before)) process.env[key] = value
    return
  }
}

async function main(): Promise<void> {
  loadDotEnv()
  let config
  try {
    config = loadConfig()
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message)
      process.exit(1)
    }
    throw err
  }
  const logger = createLogger(config)
  const server = await buildServer(config, { logger })
  const address = await server.listen()
  logger.info(
    {
      address,
      persistence: server.repository.kind,
      webDist: config.webDistDir ?? null,
      fastTimers: config.fastTimers,
      spotifyGameplay: server.providers.spotify.gameplayEnabled,
    },
    'FIRSTBEAT server listening',
  )

  let shuttingDown = false
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return
    shuttingDown = true
    logger.info({ signal }, 'shutting down')
    const force = setTimeout(() => {
      logger.error('graceful shutdown timed out; exiting')
      process.exit(1)
    }, 10_000)
    force.unref()
    server
      .close()
      .then(() => {
        logger.flush()
        process.exit(0)
      })
      .catch((err: unknown) => {
        logger.error({ err }, 'error during shutdown')
        process.exit(1)
      })
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason }, 'unhandled promise rejection')
  })
}

main().catch((err: unknown) => {
  console.error('FIRSTBEAT server failed to start', err)
  process.exit(1)
})
