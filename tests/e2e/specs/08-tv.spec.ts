import type { BrowserContextOptions } from '@playwright/test'
import { escapeRegExp, exact } from '../helpers/i18n'
import { documentText, leakingPayloads } from '../helpers/privacy'
import {
  buzz,
  expect,
  expectScreen,
  expectTvPhase,
  findDj,
  pickTrack,
  setupRoom,
  startGame,
  submitAnswer,
  test,
  type Device,
} from '../helpers/game'

/** Players hold phones; the TV is this project's 1920×1080 default. */
const PHONE: BrowserContextOptions = {
  viewport: { width: 412, height: 915 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
}

async function expectTvHides(tv: Device, secrets: readonly string[], when: string): Promise<void> {
  const text = await documentText(tv.page)
  for (const s of secrets) expect(text.includes(s), `TV shows "${s}" during ${when}`).toBe(false)
}

test('TV mode: lobby invite, leaderboard/round/category, never hidden info before the reveal, reveal after', async ({
  table,
}) => {
  const { code, host, players } = await setupRoom(table, 2, { rounds: 2 }, { context: PHONE })
  const tv = await table.tv(code)
  const { t } = tv

  // ── Lobby on the big screen ──
  await expectTvPhase(tv, 'LOBBY')
  await expect(tv.page.getByRole('img', { name: t('lobby.qrAlt', { code }) })).toBeVisible()
  await expect(tv.page.locator('.fb-tv__code')).toHaveText(code)
  // The TV page runs on 127.0.0.1 here: the invite must name an address other devices can reach,
  // i.e. the server's home-network address (D-016), not the loopback one.
  const pageOrigin = new URL(tv.page.url()).origin
  const info = (await (await tv.page.request.get(`${pageOrigin}/api/server-info`)).json()) as { lanOrigins: string[] }
  const joinHost = new URL(info.lanOrigins[0] ?? pageOrigin).host
  await expect(tv.page.getByText(t('tv.joinAt', { url: `${joinHost}/join/${code}` }))).toBeVisible()
  for (const p of players)
    await expect(
      tv.page.locator('.fb-tv__avatars').getByText(p.name, { exact: true }),
    ).toBeVisible()
  await expect(tv.page.getByText(t('tv.startsSoon'))).toBeVisible()
  await expect(host.page.getByRole('link', { name: host.t('lobby.tvConnected') })).toBeVisible()

  // ── The TV becomes the demo sound device (host picks it, the TV taps to enable audio) ──
  await host.page.getByRole('button', { name: exact(host.t('playbackSetup.demoPick')) }).click()
  await host.page.getByRole('button', { name: host.t('playbackSetup.tvDevice', { n: 1 }) }).click()
  await expect(
    host.page.getByText(
      host.t('playbackSetup.demoController', { name: host.t('playbackSetup.tvDevice', { n: 1 }) }),
    ),
  ).toBeVisible()
  await host.page.keyboard.press('Escape')
  await tv.page
    .getByRole('button', { name: new RegExp(escapeRegExp(t('audio.enableTitle'))) })
    .click()
  await expect(tv.page.getByText(t('tv.soundDevice'))).toBeVisible()
  // That tap also unlocked the background music: it plays in the lobby (D-024) …
  await expect(tv.page.getByTestId('tv-bgm')).toHaveAttribute('data-playing', 'true')
  const music = await tv.page.request.get(`${pageOrigin}/music/synth-pop-4-on-the-floor.mp3`, { headers: { range: 'bytes=0-1023' } })
  expect(music.status()).toBe(206)
  expect(music.headers()['content-type']).toContain('audio/mpeg')

  // ── Round 1: DJ selection on the TV ──
  await startGame(host, players)
  const { dj, guessers } = await findDj(players)
  await expectTvPhase(tv, 'TRACK_SELECTION')
  await expect(tv.page.getByText(t('tv.picking', { name: dj.name }))).toBeVisible()
  await expect(tv.page.getByRole('heading', { name: t('leaderboard.title') })).toBeVisible()
  for (const p of players)
    await expect(tv.page.locator('.fb-tv__board').getByText(p.name)).toBeVisible()
  await expect(tv.page.locator('.fb-tv__round')).toContainText(t('game.round', { n: 1, total: 2 }))
  await expect(tv.page.locator('.fb-tv__side')).toContainText(t('categories.free'))
  const criteria = tv.page.locator('.fb-tv__side .fb-crit__card')
  await expect(criteria).toHaveCount(2)
  await expect(criteria.filter({ hasText: t('criteria.title') })).toContainText(
    t('common.pointsShort', { n: 10 }),
  )
  await expect(criteria.filter({ hasText: t('criteria.artist') })).toContainText(
    t('common.pointsShort', { n: 5 }),
  )
  await expect(tv.page.getByTestId('buzzer')).toHaveCount(0)

  const track = await pickTrack(dj)
  const secrets = [track.title, ...(track.artist.length >= 5 ? [track.artist] : [])]
  await expectTvHides(tv, secrets, 'track lock-in')
  await expectTvPhase(tv, 'LISTENING')
  // … and fades out before the clip.
  await expect(tv.page.getByTestId('tv-bgm')).toHaveAttribute('data-playing', 'false')
  await expect(tv.page.getByText(t('game.listen'))).toBeVisible()
  await expectTvHides(tv, secrets, 'listening')

  const [answering] = guessers
  if (!answering) throw new Error('no guesser')
  await buzz(answering)
  await expectTvPhase(tv, 'ANSWERING')
  await expect(tv.page.getByText(t('tv.answering', { name: answering.name }))).toBeVisible()
  await expectTvHides(tv, secrets, 'answering')
  expect(leakingPayloads(tv.wire.snapshot(), secrets), 'TV received hidden track data').toEqual([])

  // ── Reveal on the TV ──
  await submitAnswer(answering, { title: track.title, artist: track.artist })
  await expect(tv.page.getByRole('heading', { name: track.title, exact: true })).toBeVisible()
  await expect(tv.page.locator('.fb-reveal')).toContainText(track.artist)
  await expect(tv.page.locator('.fb-reveal')).toContainText(
    t('reveal.nextDj', { name: answering.name }),
  )

  // ── Next round: leaderboard carries the points ──
  await expectTvPhase(tv, ['DJ_SELECTION', 'TRACK_SELECTION'], 20_000)
  await expect(
    tv.page.locator('.fb-tv__board .fb-lb__row').filter({ hasText: answering.name }),
  ).toContainText('15p')
  await expect(tv.page.locator('.fb-tv__round')).toContainText(t('game.round', { n: 2, total: 2 }))
  await expectScreen(answering, 'pick')
})
