import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, devices, type LaunchOptions } from '@playwright/test'

/**
 * FIRSTBEAT multiplayer E2E tests.
 *
 * `webServer` builds the web app + server and starts the PRODUCTION server (apps/server/dist) on a
 * dedicated port, serving apps/web/dist, with shortened phase timers (FIRSTBEAT_FAST_TIMERS=1), an
 * in-memory room store (no DATABASE_URL) and a raised room-entry rate limit (every simulated player
 * comes from 127.0.0.1). Every test creates its own room, so tests never share game state.
 *
 * Browsers: `npx playwright install chromium webkit` (from tests/e2e). If the exact Chromium build is
 * not downloadable, point PLAYWRIGHT_CHROMIUM_PATH at any cached Chromium / headless-shell binary.
 */
const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')

const PORT = Number(process.env.E2E_PORT ?? 4310)
const BASE_URL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`
const CI = !!process.env.CI

const chromiumLaunch: LaunchOptions = {
  // Demo audio: let the AudioContext start without a gesture (the tests still tap the unlock card).
  args: ['--autoplay-policy=no-user-gesture-required'],
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
    : {}),
}

export default defineConfig({
  testDir: './specs',
  // Each test drives 3–5 browser contexts against one server with real-time phase timers: running
  // tests one at a time keeps timing-sensitive steps (5 s answer window) reliable on small machines.
  fullyParallel: false,
  workers: Number(process.env.E2E_WORKERS ?? 1),
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: './test-results',
  use: {
    baseURL: BASE_URL,
    locale: 'et-EE',
    timezoneId: 'Europe/Tallinn',
    // The PWA service worker would cache the app shell between builds; tests always hit the server.
    serviceWorkers: 'block',
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'mobile-chromium',
      testIgnore: /tv\.spec\.ts/,
      use: { ...devices['Pixel 7'], launchOptions: chromiumLaunch },
    },
    {
      name: 'mobile-webkit',
      testIgnore: [/tv\.spec\.ts/, /api\.spec\.ts/],
      use: { ...devices['iPhone 14'] },
    },
    {
      name: 'tv',
      testMatch: /tv\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1920, height: 1080 },
        launchOptions: chromiumLaunch,
      },
    },
  ],
  webServer: {
    // Same steps as `pnpm --filter @firstbeat/web build` (vite build) and the server's esbuild bundle,
    // with quiet logs; then the production entry point.
    command:
      'pnpm --filter @firstbeat/web exec vite build --logLevel warn && pnpm --silent --filter @firstbeat/server build && node apps/server/dist/index.js',
    cwd: repoRoot,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !CI,
    timeout: 180_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(PORT),
      WEB_ORIGIN: BASE_URL,
      WEB_DIST_DIR: resolve(repoRoot, 'apps/web/dist'),
      FIRSTBEAT_FAST_TIMERS: '1',
      // No live Wikipedia lookups from the test run.
      FACTS_ENABLED: 'false',
      // Every simulated player, room and TV comes from 127.0.0.1: lift the per-IP abuse limits.
      RATE_LIMIT_ROOM_ENTRY_PER_MINUTE: '10000',
      MAX_ROOMS_PER_IP: '10000',
      MAX_SOCKETS_PER_IP: '10000',
      RATE_LIMIT_FAILED_LOOKUPS_PER_MINUTE: '10000',
      LOG_LEVEL: 'warn',
      // Empty = unset: rooms stay in memory even if a developer .env sets DATABASE_URL.
      DATABASE_URL: '',
      SPOTIFY_GAMEPLAY_ENABLED: 'false',
    },
  },
})
