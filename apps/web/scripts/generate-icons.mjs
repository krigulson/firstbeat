/**
 * Renders the FIRSTBEAT logo SVG into PWA icon PNGs (run once; output is committed):
 *   node apps/web/scripts/generate-icons.mjs
 * Produces public/icons/{icon-192,icon-512,icon-maskable-512,apple-touch-icon}.png
 */
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { launchChromium } from './playwright.mjs'

const OUT = fileURLToPath(new URL('../public/icons/', import.meta.url))

const GRADIENT = `<linearGradient id="g" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
  <stop offset="0" stop-color="#7B5CFF"/><stop offset="0.55" stop-color="#A855F7"/><stop offset="1" stop-color="#FF4FDB"/>
</linearGradient>
<linearGradient id="s" x1="0" y1="0" x2="0" y2="64" gradientUnits="userSpaceOnUse">
  <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.28"/><stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0"/>
</linearGradient>`
const WAVE = 'M11 33h8.5l3.6-7.5 5.2 17 5.6-26 5 21.5 2.8-6.5 2.3 1.5H53'

/** rounded = app-icon shape with transparent corners; fullBleed = square (maskable / iOS). */
function svg({ rounded, scale }) {
  const rx = rounded ? 16 : 0
  const t = (1 - scale) * 32
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="100%" height="100%">
  <defs>${GRADIENT}</defs>
  <rect width="64" height="64" rx="${rx}" fill="url(#g)"/>
  <rect width="64" height="64" rx="${rx}" fill="url(#s)"/>
  <g transform="translate(${t} ${t}) scale(${scale})">
    <path d="${WAVE}" fill="none" stroke="#FFFFFF" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>`
}

const TARGETS = [
  { file: 'icon-192.png', size: 192, rounded: true, scale: 1 },
  { file: 'icon-512.png', size: 512, rounded: true, scale: 1 },
  // Maskable: full-bleed background, artwork inside the 80% safe zone.
  { file: 'icon-maskable-512.png', size: 512, rounded: false, scale: 0.72 },
  // iOS applies its own rounded mask; no transparency allowed.
  { file: 'apple-touch-icon.png', size: 180, rounded: false, scale: 0.86 },
]

await mkdir(OUT, { recursive: true })
const browser = await launchChromium()
try {
  for (const t of TARGETS) {
    const page = await browser.newPage({ viewport: { width: t.size, height: t.size }, deviceScaleFactor: 1 })
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg(t)}</body></html>`,
    )
    await page.screenshot({ path: `${OUT}${t.file}`, omitBackground: true })
    await page.close()
    process.stdout.write(`wrote ${t.file}\n`)
  }
} finally {
  await browser.close()
}
