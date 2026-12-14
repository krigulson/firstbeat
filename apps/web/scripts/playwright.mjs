// Resolves Playwright from the e2e workspace package (the web app does not depend on it).
import { existsSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(new URL('../../../tests/e2e/package.json', import.meta.url))

/**
 * Falls back to any cached headless-shell build when the exact revision Playwright expects is
 * not downloaded (offline dev machines). Override with PLAYWRIGHT_CHROMIUM_PATH.
 */
function findCachedHeadlessShell() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), 'Library', 'Caches', 'ms-playwright')
  if (!existsSync(cache)) return undefined
  const dirs = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse()
  for (const d of dirs) {
    for (const arch of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64', 'chrome-headless-shell-linux64']) {
      const bin = join(cache, d, arch, 'chrome-headless-shell')
      if (existsSync(bin)) return bin
    }
  }
  return undefined
}

export async function launchChromium() {
  const mod = await import(require.resolve('@playwright/test'))
  const chromium = mod.chromium ?? mod.default.chromium
  try {
    return await chromium.launch()
  } catch (err) {
    const executablePath = findCachedHeadlessShell()
    if (!executablePath) throw err
    return chromium.launch({ executablePath })
  }
}
