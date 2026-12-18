/**
 * Multiplayer test harness: every simulated device is its own BrowserContext (own localStorage =
 * own identity + session tokens), driven only through the UI. Screens are identified by the
 * `data-screen` attribute RoomStage renders for the current phase × role.
 */
import {
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Locator,
  type Page,
  type TestInfo,
} from '@playwright/test'
import { escapeRegExp, exact, translator, type Locale } from './i18n'
import { WireCapture } from './privacy'

export type Screen =
  | 'lobby'
  | 'announce'
  | 'pick'
  | 'waitDj'
  | 'preparing'
  | 'countdown'
  | 'listening'
  | 'locked'
  | 'answering'
  | 'waitAnswer'
  | 'validation'
  | 'reveal'
  | 'roundComplete'
  | 'final'
  | 'suspended'
  | 'aborted'

export type T = ReturnType<typeof translator>

export interface Device {
  /** Name used in assertion messages and failure screenshots. */
  readonly label: string
  readonly page: Page
  readonly context: BrowserContext
  readonly locale: Locale
  readonly t: T
  /** Everything this device received over Socket.IO (privacy assertions). */
  readonly wire: WireCapture
}

export interface Player extends Device {
  readonly name: string
}

export const IDENTITY_KEY = 'firstbeat:identity:v1'

/** Distinct, UI-text-safe player names (host first). */
export const NAMES = ['Kaarel', 'Liisbet', 'Märten', 'Triinu', 'Oskar'] as const

const AVATARS = [
  { emoji: '🎧', hue: 262 },
  { emoji: '🦄', hue: 315 },
  { emoji: '🐙', hue: 190 },
  { emoji: '🦊', hue: 32 },
  { emoji: '🐸', hue: 140 },
] as const

/** A TV / laptop screen, whatever the project's default device is. */
export const TV_CONTEXT: BrowserContextOptions = {
  viewport: { width: 1920, height: 1080 },
  isMobile: false,
  hasTouch: false,
  deviceScaleFactor: 1,
}

/** Small Android phone (360×640 CSS px). */
export const SMALL_PHONE: BrowserContextOptions = {
  viewport: { width: 360, height: 640 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
}

export interface DeviceOptions {
  locale?: Locale
  /** Pre-seed the profile in localStorage (skip the profile screen). Default true for players. */
  identity?: { name: string; emoji: string; hue: number } | null
  context?: BrowserContextOptions
}

/** All devices of one test. Closes them at the end and attaches screenshots of failures. */
export class Table {
  readonly devices: Device[] = []
  readonly pageErrors: string[] = []
  private seq = 0

  constructor(
    private readonly browser: Browser,
    private readonly testInfo: TestInfo,
  ) {}

  async device(label: string, options: DeviceOptions = {}): Promise<Device> {
    const locale = options.locale ?? 'et'
    const context = await this.browser.newContext(options.context ?? {})
    if (options.identity) {
      const value = JSON.stringify({
        name: options.identity.name,
        avatar: { emoji: options.identity.emoji, hue: options.identity.hue },
        locale,
      })
      // Only when absent: a profile/language changed through the UI must survive reloads.
      await context.addInitScript(
        ({ key, json }) => {
          try {
            if (!localStorage.getItem(key)) localStorage.setItem(key, json)
          } catch {
            // storage unavailable — the profile screen will ask
          }
        },
        { key: IDENTITY_KEY, json: value },
      )
    }
    const page = await context.newPage()
    this.watch(label, page)
    const device: Device = {
      label,
      page,
      context,
      locale,
      t: translator(locale),
      wire: new WireCapture(page),
    }
    this.devices.push(device)
    return device
  }

  /** A player device with a seeded profile. `index` picks the name/avatar (0 = host). */
  async player(
    index: number,
    options: Omit<DeviceOptions, 'identity'> & { name?: string } = {},
  ): Promise<Player> {
    const name = options.name ?? NAMES[index] ?? `Player${index}`
    const avatar = AVATARS[index % AVATARS.length] ?? AVATARS[0]
    const device = await this.device(name, { ...options, identity: { name, ...avatar } })
    return { ...device, name }
  }

  /** A TV spectator showing `/tv/<code>`. */
  async tv(code: string, options: Omit<DeviceOptions, 'identity'> = {}): Promise<Device> {
    const tv = await this.device(`TV${++this.seq}`, {
      context: TV_CONTEXT,
      ...options,
      identity: null,
    })
    await tv.page.goto(`/tv/${code}`)
    await expect(tvStage(tv)).toBeVisible()
    return tv
  }

  /** Re-attach listeners after a device opened a fresh page in its existing context. */
  watch(label: string, page: Page): void {
    page.on('pageerror', (err) => this.pageErrors.push(`[${label}] ${err.message}`))
  }

  async dispose(): Promise<void> {
    const failed = this.testInfo.status !== this.testInfo.expectedStatus
    for (const d of this.devices) {
      if (failed) {
        for (const [i, page] of d.context.pages().entries()) {
          const body = await page.screenshot({ fullPage: true }).catch(() => null)
          if (body)
            await this.testInfo.attach(`${d.label}-${i}.png`, { body, contentType: 'image/png' })
        }
      }
      await d.context.close().catch(() => undefined)
    }
  }
}

export const test = base.extend<{ table: Table }>({
  table: async ({ browser }, use, testInfo) => {
    const table = new Table(browser, testInfo)
    await use(table)
    await table.dispose()
    // Uncaught exceptions in any device fail the test (console errors from dropped sockets don't).
    expect(table.pageErrors, 'uncaught page errors').toEqual([])
  },
})

export { expect }

// ───────────────────────────── screens ─────────────────────────────

export function stage(page: Page): Locator {
  return page.locator('.fb-stage[data-screen]')
}

export function tvStage(tv: Device): Locator {
  return tv.page.locator('.fb-tv[data-phase]')
}

/** Current screen without waiting (null while connecting / outside the room). */
export async function screenOf(device: Device): Promise<string | null> {
  return device.page
    .evaluate(() => document.querySelector('.fb-stage')?.getAttribute('data-screen') ?? null)
    .catch(() => null)
}

export async function expectScreen(
  device: Device,
  screens: Screen | readonly Screen[],
  timeout = 15_000,
): Promise<void> {
  const list = typeof screens === 'string' ? [screens] : screens
  await expect(
    stage(device.page),
    `${device.label} should show ${list.join(' | ')}`,
  ).toHaveAttribute('data-screen', new RegExp(`^(${list.join('|')})$`), { timeout })
}

export async function expectTvPhase(
  tv: Device,
  phases: string | readonly string[],
  timeout = 15_000,
): Promise<void> {
  const list = typeof phases === 'string' ? [phases] : phases
  await expect(tvStage(tv), `${tv.label} phase`).toHaveAttribute(
    'data-phase',
    new RegExp(`^(${list.join('|')})$`),
    {
      timeout,
    },
  )
}

// ───────────────────────────── room setup ─────────────────────────────

export interface TestSettings {
  roomName?: string
  /** Default 2. */
  rounds?: number
  /** Default 'min' (5 s via "Muu" + stepper). 10 / 15 / 20 use the presets. */
  clipSec?: 'min' | 10 | 15 | 20
  /** Default 'min' (5 s). */
  answerSec?: 'min' | number
  /** Default 'min' (10 s). */
  selectionSec?: 'min' | number
  /** Year criterion on/off. Default off: title (10p) + artist (5p) keeps scoring deterministic. */
  year?: boolean
  /** Default 'automatic' (no DJ review round-trip). */
  validation?: 'automatic' | 'dj_review'
  /** Default 'demo' (synthesized audio on the host device). */
  playback?: 'demo' | 'manual'
  /** Auto DJ: the game picks every song and everyone guesses (needs demo playback). Default off. */
  autoDj?: boolean
  /** "Ütle valjusti": answers said out loud, voted at the reveal. Default 'type'. */
  answerStyle?: 'type' | 'aloud'
}

/** Sets an AppStepper to `target` (or its minimum) through its −/+ buttons. */
export async function setStepper(
  page: Page,
  t: T,
  label: string,
  target: number | 'min',
): Promise<void> {
  const group = page.getByRole('group', { name: label, exact: true })
  const dec = group.getByRole('button', { name: t('settings.decrease', { label }) })
  const inc = group.getByRole('button', { name: t('settings.increase', { label }) })
  const output = group.locator('output')
  for (let i = 0; i < 80; i++) {
    if (target === 'min') {
      if (await dec.isDisabled()) return
      await dec.click()
      continue
    }
    const value = Number.parseInt((await output.textContent()) ?? '', 10)
    if (value === target) return
    await (value > target ? dec : inc).click()
  }
  throw new Error(`stepper ${label} did not reach ${target}`)
}

/** Fills the create-room form with test-friendly settings (through the real UI). */
export async function fillCreateForm(page: Page, t: T, s: TestSettings = {}): Promise<void> {
  await expect(page.getByRole('heading', { name: t('create.title') })).toBeVisible()
  if (s.roomName) await page.getByLabel(t('create.roomName')).fill(s.roomName)

  const year = page.getByRole('button', { name: t('criteria.year'), exact: true })
  if ((s.year ?? false) !== ((await year.getAttribute('aria-pressed')) === 'true'))
    await year.click()
  await expect(year).toHaveAttribute('aria-pressed', String(s.year ?? false))

  const clip = s.clipSec ?? 'min'
  const clipGroup = page.getByRole('radiogroup', { name: t('settings.clipLength') })
  if (clip === 'min') {
    await clipGroup.getByRole('radio', { name: t('settings.clipCustom') }).click()
    await setStepper(page, t, t('settings.clipLength'), 'min')
  } else {
    await clipGroup.getByRole('radio', { name: t('common.seconds', { n: clip }) }).click()
  }

  await setStepper(page, t, t('settings.rounds'), s.rounds ?? 2)

  await page.getByRole('button', { name: t('create.advanced') }).click()
  await setStepper(page, t, t('settings.answerTime'), s.answerSec ?? 'min')
  await setStepper(page, t, t('settings.selectionTime'), s.selectionSec ?? 'min')
  await page
    .getByRole('radiogroup', { name: t('settings.validationMode') })
    .getByRole('radio', { name: t(`validationModes.${s.validation ?? 'automatic'}`) })
    .click()

  const mode = page.getByRole('radio', {
    name: new RegExp(`^${escapeRegExp(t(`playbackModes.${s.playback ?? 'demo'}`))}`),
  })
  await mode.click()
  await expect(mode).toHaveAttribute('aria-checked', 'true')

  if (s.answerStyle === 'aloud') {
    const aloud = page
      .getByRole('radiogroup', { name: t('settings.answerStyle') })
      .getByRole('radio', { name: t('answerStyles.aloud') })
    await aloud.click()
    await expect(aloud).toHaveAttribute('aria-checked', 'true')
  }

  if (s.autoDj) {
    const autoDj = page.getByRole('switch', { name: t('settings.autoDj'), exact: true })
    await autoDj.click()
    await expect(autoDj).toHaveAttribute('aria-checked', 'true')
  }
}

/** Host creates a room via /create; returns the room code. */
export async function createRoom(host: Player, settings: TestSettings = {}): Promise<string> {
  const { page, t } = host
  await page.goto('/create')
  await fillCreateForm(page, t, settings)
  await page.getByRole('button', { name: exact(t('create.submit')) }).click()
  await page.waitForURL(/\/room\/[A-Z2-9]{5}$/)
  await expectScreen(host, 'lobby')
  return roomCodeFromUrl(page)
}

export function roomCodeFromUrl(page: Page): string {
  const code = new URL(page.url()).pathname.split('/').pop()
  if (!code) throw new Error(`no room code in ${page.url()}`)
  return code
}

/** Player opens the invite link `/join/<code>` (what the QR code encodes) and joins. */
export async function joinRoom(player: Player, code: string): Promise<void> {
  const { page, t } = player
  await page.goto(`/join/${code}`)
  await page.getByRole('button', { name: exact(t('join.submit')) }).click()
  await page.waitForURL(new RegExp(`/room/${code}$`))
  await expectScreen(player, 'lobby')
}

/** Host + `guests` players in one room (host first). */
export async function setupRoom(
  table: Table,
  guests: number,
  settings: TestSettings = {},
  options: Omit<DeviceOptions, 'identity'> = {},
): Promise<{ code: string; host: Player; players: Player[] }> {
  const host = await table.player(0, options)
  const code = await createRoom(host, settings)
  const players: Player[] = [host]
  for (let i = 1; i <= guests; i++) {
    const p = await table.player(i, options)
    await joinRoom(p, code)
    players.push(p)
  }
  await expect(lobbyPlayers(host).getByRole('listitem')).toHaveCount(players.length)
  return { code, host, players }
}

export function lobbyPlayers(device: Device): Locator {
  return device.page.getByTestId('player-list')
}

/** Taps the demo-sound unlock card when this device is the playback controller and it is shown. */
export async function unlockSoundIfAsked(device: Device): Promise<void> {
  const tap = device.page.getByRole('button', {
    name: new RegExp(escapeRegExp(device.t('audio.enableTitle'))),
  })
  if (await tap.isVisible()) {
    await tap.click()
    await expect(device.page.getByText(device.t('audio.enabled'), { exact: true })).toBeVisible()
  }
}

/** Host unlocks demo sound (if this device plays it) and starts; everyone leaves the lobby. */
export async function startGame(host: Player, players: readonly Player[]): Promise<void> {
  await unlockSoundIfAsked(host)
  const start = host.page.getByRole('button', { name: exact(host.t('lobby.start')) })
  await expect(start).toBeEnabled()
  await start.click()
  for (const p of players) await expectScreen(p, ['announce', 'pick', 'waitDj'])
}

/** Waits until exactly one player is on the DJ's track-selection screen. */
export async function findDj(
  players: readonly Player[],
  timeout = 15_000,
): Promise<{ dj: Player; guessers: Player[] }> {
  let dj: Player | undefined
  await expect
    .poll(
      async () => {
        const screens = await Promise.all(players.map(screenOf))
        const picks = players.filter((_, i) => screens[i] === 'pick')
        dj = picks.length === 1 ? picks[0] : undefined
        return (
          screens.filter((s) => s === 'pick').length === 1 &&
          screens.filter((s) => s === 'waitDj').length === players.length - 1
        )
      },
      { timeout, message: 'one DJ on "pick", everyone else on "waitDj"' },
    )
    .toBe(true)
  if (!dj) throw new Error('DJ not found')
  const theDj = dj
  return { dj: theDj, guessers: players.filter((p) => p !== theDj) }
}

export interface PickedTrack {
  title: string
  artist: string
}

/**
 * DJ locks in a suggestion. Default: the one with the longest title (a long title cannot be
 * confused with UI copy in the privacy assertions).
 */
export async function pickTrack(
  dj: Player,
  which: 'longest' | number = 'longest',
): Promise<PickedTrack> {
  const { page, t } = dj
  const rows = page.getByTestId('candidate')
  await expect(rows.first()).toBeVisible()
  const titles = await page.getByTestId('candidate-title').allTextContents()
  const artists = await page.getByTestId('candidate-artist').allTextContents()
  let index = typeof which === 'number' ? which : 0
  if (which === 'longest')
    titles.forEach((title, i) =>
      title.trim().length > (titles[index] ?? '').trim().length ? (index = i) : 0,
    )
  const title = titles[index]?.trim()
  const artist = artists[index]?.trim()
  if (!title || !artist) throw new Error('no track candidates')
  await rows.nth(index).click()
  await expect(rows.nth(index)).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: exact(t('dj.confirm')) }).click()
  // SELECT_TRACK moves the room to PREPARING_PLAYBACK at once.
  await expect(stage(page)).not.toHaveAttribute('data-screen', 'pick')
  return { title, artist }
}

/** DJ searches the catalog and locks in the first result whose title contains `titlePart`. */
export async function searchAndPickTrack(
  dj: Player,
  query: string,
  titlePart: string,
): Promise<PickedTrack> {
  const { page, t } = dj
  await expect(page.getByTestId('candidate').first()).toBeVisible()
  await page.getByLabel(t('dj.searchLabel')).fill(query)
  const row = page
    .getByTestId('candidate')
    .filter({ has: page.getByTestId('candidate-title').filter({ hasText: titlePart }) })
    .first()
  await expect(row).toBeVisible()
  const title = (await row.getByTestId('candidate-title').textContent())?.trim()
  const artist = (await row.getByTestId('candidate-artist').textContent())?.trim()
  if (!title || !artist) throw new Error(`no search result for ${query}`)
  await row.click()
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: exact(t('dj.confirm')) }).click()
  await expect(stage(page)).not.toHaveAttribute('data-screen', 'pick')
  return { title, artist }
}

export function buzzer(device: Device): Locator {
  return device.page.getByTestId('buzzer')
}

/** Waits for an open buzzer on this device. */
export async function expectBuzzerReady(device: Device, timeout = 15_000): Promise<void> {
  await expect(buzzer(device), `${device.label} buzzer ready`).toHaveAttribute(
    'data-state',
    'ready',
    { timeout },
  )
}

/**
 * Presses the buzzer with real pointer input. `force` skips Playwright's "stable" check only: the
 * buzzer's idle breathe animation never stops, but the press still lands at its centre.
 */
export async function pressBuzzer(device: Device, how: 'click' | 'tap' = 'click'): Promise<void> {
  const button = buzzer(device).getByRole('button')
  if (how === 'tap') await button.tap({ force: true })
  else await button.click({ force: true })
}

export async function buzz(device: Device): Promise<void> {
  await expectBuzzerReady(device)
  await pressBuzzer(device)
}

export interface AnswerFields {
  title?: string
  artist?: string
  year?: string
}

export function answerField(device: Device, criterion: keyof AnswerFields): Locator {
  return device.page.getByLabel(device.t(`criteria.${criterion}`), { exact: true })
}

/** On the answering screen: fill the given fields and submit. */
export async function submitAnswer(device: Device, answer: AnswerFields): Promise<void> {
  await expectScreen(device, 'answering')
  for (const key of ['title', 'artist', 'year'] as const) {
    const value = answer[key]
    if (value !== undefined) await answerField(device, key).fill(value)
  }
  await device.page.getByRole('button', { name: exact(device.t('answer.submit')) }).click()
}

/** The player's own score in the game header ("12p"). */
export function myScore(device: Device): Locator {
  return device.page.getByRole('button', { name: device.t('leaderboard.open') })
}

export async function expectMyScore(device: Device, points: number): Promise<void> {
  await expect(myScore(device), `${device.label} score`).toHaveText(
    device.t('common.pointsShort', { n: points }),
  )
}

/** Plays one round: DJ picks, `winner` buzzes and answers title + artist correctly. */
export async function playCorrectRound(
  players: readonly Player[],
  chooseWinner?: (dj: Player, guessers: Player[]) => Player,
) {
  const { dj, guessers } = await findDj(players)
  const track = await pickTrack(dj)
  const winner = chooseWinner ? chooseWinner(dj, guessers) : guessers[0]
  if (!winner) throw new Error('no guesser')
  await buzz(winner)
  await submitAnswer(winner, { title: track.title, artist: track.artist })
  return { dj, guessers, winner, track }
}

/**
 * No horizontal scrolling on the current page (1 px rounding tolerance). Measured against the
 * device's viewport width: on mobile browsers overflowing content also widens `innerWidth`
 * (the page gets zoomed out), so that alone would hide the problem.
 */
export async function expectNoHorizontalOverflow(device: Device, where: string): Promise<void> {
  const viewportWidth = device.page.viewportSize()?.width ?? 0
  const result = await device.page.evaluate((limit) => {
    const offenders: string[] = []
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && (r.right > limit + 1 || r.left < -1)) {
        offenders.push(
          `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '')
            .split(' ')
            .join('.')} [${Math.round(r.left)}..${Math.round(r.right)}]`,
        )
      }
    }
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      offenders: offenders.slice(0, 8),
    }
  }, viewportWidth)
  const message = `${device.label}: horizontal overflow on ${where} (viewport ${viewportWidth}, innerWidth ${result.innerWidth}) ${result.offenders.join(', ')}`
  expect(result.scrollWidth, message).toBeLessThanOrEqual(viewportWidth + 1)
  expect(result.innerWidth, message).toBeLessThanOrEqual(viewportWidth + 1)
}
