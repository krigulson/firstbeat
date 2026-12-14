/**
 * Screenshots of the dev screen gallery + public pages for visual comparison with
 * design/ui-ux-concept.png. Needs a running dev server (pnpm --filter @firstbeat/web dev).
 *
 *   node apps/web/scripts/screenshots.mjs --base http://localhost:5173 --out /tmp/shots [--lang en] [ids...]
 *
 * Phone screens: 390×844 @2x. TV screens: 1920×1080 @1x.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { launchChromium } from './playwright.mjs'

const args = process.argv.slice(2)
function opt(name, fallback) {
  const i = args.indexOf(`--${name}`)
  if (i === -1) return fallback
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
const BASE = opt('base', 'http://localhost:5173')
const OUT = opt('out', join(process.cwd(), 'screenshots'))
const LANG = opt('lang', 'et')
const only = args

const IDENTITY = JSON.stringify({ name: 'Liis', avatar: { emoji: '🦄', hue: 315 }, locale: LANG })

const PAGES = [
  { id: 'page-landing', path: '/', kind: 'phone', identity: false },
  { id: 'page-landing-profile', path: '/', kind: 'phone', identity: true },
  { id: 'page-profile', path: '/profile', kind: 'phone', identity: false },
  { id: 'page-create', path: '/create', kind: 'phone', identity: true },
  { id: 'page-join', path: '/join/Q7F8K', kind: 'phone', identity: true },
  { id: 'page-tv-connect', path: '/tv', kind: 'tv', identity: false },
]

await mkdir(OUT, { recursive: true })
const browser = await launchChromium()
try {
  // Discover gallery fixtures from the index page.
  const probe = await browser.newPage()
  await probe.goto(`${BASE}/dev/screens`, { waitUntil: 'networkidle' })
  const fixtures = await probe.$$eval('.fb-gallery li', (items) =>
    items.map((li) => ({
      id: li.querySelector('code')?.textContent ?? '',
      kind: li.closest('ul')?.previousElementSibling?.textContent === 'TV' ? 'tv' : 'phone',
    })),
  )
  await probe.close()

  const targets = [
    ...PAGES,
    ...fixtures.map((f) => ({ id: f.id, path: `/dev/screens?s=${f.id}&lang=${LANG}`, kind: f.kind, identity: true })),
  ].filter((t) => only.length === 0 || only.includes(t.id))

  for (const t of targets) {
    const phone = t.kind === 'phone'
    const context = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1920, height: 1080 },
      deviceScaleFactor: phone ? 2 : 1,
      isMobile: phone,
      hasTouch: phone,
      locale: LANG === 'et' ? 'et-EE' : 'en-US',
    })
    await context.addInitScript(
      ([identity, lang, withIdentity]) => {
        try {
          if (withIdentity) localStorage.setItem('firstbeat:identity:v1', identity)
          else localStorage.setItem('firstbeat:identity:v1', JSON.stringify({ name: '', avatar: { emoji: '🎧', hue: 262 }, locale: lang }))
        } catch {
          /* ignore */
        }
      },
      [IDENTITY, LANG, t.identity],
    )
    const page = await context.newPage()
    await page.goto(`${BASE}${t.path}`, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(1300)
    const file = join(OUT, `${t.id}.png`)
    await page.screenshot({ path: file })
    process.stdout.write(`${file}\n`)
    await context.close()
  }
} finally {
  await browser.close()
}
