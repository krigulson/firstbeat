import type { BrowserContextOptions } from '@playwright/test'
import {
  buzzer,
  createRoom,
  expect,
  expectBuzzerReady,
  expectNoHorizontalOverflow,
  expectScreen,
  findDj,
  joinRoom,
  pickTrack,
  pressBuzzer,
  SMALL_PHONE,
  startGame,
  submitAnswer,
  test,
  type Device,
  type Player,
} from '../helpers/game'

/** The buzzer is entirely inside the viewport at the current scroll position, and its centre hits it. */
async function expectBuzzerTappableWithoutScrolling(device: Device): Promise<void> {
  const button = buzzer(device).getByRole('button')
  const metrics = await button.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return {
      top: r.top,
      bottom: r.bottom,
      left: r.left,
      right: r.right,
      width: window.innerWidth,
      height: window.innerHeight,
      scrollY: window.scrollY,
      centreHitsButton: !!hit && el.contains(hit),
    }
  })
  const where = `${device.label} buzzer ${JSON.stringify(metrics)}`
  expect(metrics.scrollY, `${where}: page is scrolled`).toBe(0)
  expect(metrics.top, where).toBeGreaterThanOrEqual(0)
  expect(metrics.left, where).toBeGreaterThanOrEqual(0)
  expect(metrics.bottom, where).toBeLessThanOrEqual(metrics.height)
  expect(metrics.right, where).toBeLessThanOrEqual(metrics.width)
  expect(metrics.centreHitsButton, `${where}: centre is covered`).toBe(true)
}

const DEVICES: Array<{ title: string; context: BrowserContextOptions }> = [
  { title: 'small phone 360×640', context: SMALL_PHONE },
  // Pixel 7 in mobile-chromium, iPhone 14 in mobile-webkit.
  { title: 'project phone profile', context: {} },
]

for (const { title, context } of DEVICES) {
  test(`${title}: buzzer fits without scrolling and key screens never scroll sideways`, async ({
    table,
  }) => {
    const host = await table.player(0, { context })
    await host.page.goto('/')
    await expectNoHorizontalOverflow(host, 'landing')
    await host.page.goto('/create')
    await expectNoHorizontalOverflow(host, 'create')
    const code = await createRoom(host, { rounds: 1 })
    await expectNoHorizontalOverflow(host, 'lobby (host)')

    const players: Player[] = [host]
    for (const i of [1, 2]) {
      const p = await table.player(i, { context })
      await p.page.goto(`/join/${code}`)
      await expectNoHorizontalOverflow(p, 'join')
      await joinRoom(p, code)
      await expectNoHorizontalOverflow(p, 'lobby')
      players.push(p)
    }

    await startGame(host, players)
    const { dj, guessers } = await findDj(players)
    await expectNoHorizontalOverflow(dj, 'track selection (DJ)')
    for (const g of guessers) await expectNoHorizontalOverflow(g, 'waiting for DJ')
    const track = await pickTrack(dj)

    for (const g of guessers) {
      await expectScreen(g, 'listening')
      await expectBuzzerReady(g)
      await expectNoHorizontalOverflow(g, 'listening')
    }
    await expectScreen(dj, 'listening')
    await expectNoHorizontalOverflow(dj, 'listening (DJ)')
    // Guests never scrolled; the host may have (it tapped "Start" at the bottom of the lobby).
    for (const g of guessers.filter((g) => g !== host))
      await expectBuzzerTappableWithoutScrolling(g)

    const [answering] = guessers.filter((g) => g !== host)
    if (!answering) throw new Error('no guest guesser')
    await pressBuzzer(answering, 'tap')
    await expectScreen(answering, 'answering')
    await expectNoHorizontalOverflow(answering, 'answering')
    await expect(
      answering.page.getByRole('button', { name: answering.t('answer.submit') }),
    ).toBeVisible()
    await submitAnswer(answering, { title: track.title, artist: track.artist })

    await expectScreen(answering, ['validation', 'reveal'])
    await expect(
      answering.page.getByRole('heading', { name: track.title, exact: true }),
    ).toBeVisible()
    await expectNoHorizontalOverflow(answering, 'reveal')
    for (const p of players) {
      await expectScreen(p, 'final', 20_000)
      await expectNoHorizontalOverflow(p, 'final results')
    }
  })
}
