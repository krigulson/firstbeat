import { exact } from '../helpers/i18n'
import {
  expect,
  expectScreen,
  fillCreateForm,
  joinRoom,
  lobbyPlayers,
  NAMES,
  roomCodeFromUrl,
  setupRoom,
  test,
  type Player,
} from '../helpers/game'

test.describe('lobby', () => {
  test('host creates a room through the profile flow; three players join and see the same lobby', async ({
    table,
  }) => {
    // Host starts from scratch: no stored profile → landing → profile → create.
    const hostDevice = await table.device('host', { identity: null })
    const { page, t } = hostDevice
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Pick. Buzz. Win.' })).toBeVisible()
    await page.getByRole('button', { name: exact(t('landing.createRoom')) }).click()
    await page.waitForURL(/\/profile\?next=/)
    await page.getByLabel(t('profile.name')).fill(NAMES[0])
    await page.getByRole('radio', { name: t('profile.emojiOption', { emoji: '🎸' }) }).click()
    await page.getByRole('button', { name: exact(t('common.continue')) }).click()
    await page.waitForURL(/\/create$/)
    await fillCreateForm(page, t, { roomName: 'E2E lobby' })
    await page.getByRole('button', { name: exact(t('create.submit')) }).click()
    await page.waitForURL(/\/room\/[A-Z2-9]{5}$/)
    const code = roomCodeFromUrl(page)
    const host: Player = { ...hostDevice, name: NAMES[0] }
    await expectScreen(host, 'lobby')

    // Two players use the invite link, one types the code on the landing page.
    const guests: Player[] = []
    for (const i of [1, 2]) {
      const p = await table.player(i)
      await joinRoom(p, code)
      guests.push(p)
    }
    const typist = await table.player(3)
    await typist.page.goto('/')
    await typist.page.getByLabel(typist.t('landing.codeLabel')).fill(code.toLowerCase())
    await typist.page.getByRole('button', { name: typist.t('landing.join') }).click()
    await typist.page.waitForURL(new RegExp(`/join/${code}$`))
    await typist.page.getByRole('button', { name: exact(typist.t('join.submit')) }).click()
    await expectScreen(typist, 'lobby')
    guests.push(typist)

    const everyone = [host, ...guests]
    for (const viewer of everyone) {
      const list = lobbyPlayers(viewer)
      await expect(list.getByRole('listitem'), `${viewer.label} sees all players`).toHaveCount(4)
      for (const p of everyone)
        await expect(list.getByRole('listitem').filter({ hasText: p.name })).toHaveCount(1)
      await expect(viewer.page.getByText(viewer.t('common.players', { n: 4 }, 4))).toBeVisible()
      await expect(viewer.page.getByRole('heading', { name: 'E2E lobby' })).toBeVisible()

      // Exactly one crown, on the host's row; everyone else shows a green "online" dot.
      await expect(list.getByRole('img', { name: viewer.t('common.host') })).toHaveCount(1)
      await expect(
        list
          .getByRole('listitem')
          .filter({ hasText: host.name })
          .getByRole('img', { name: viewer.t('common.host') }),
      ).toBeVisible()
      await expect(list.getByRole('img', { name: exact(viewer.t('common.online')) })).toHaveCount(3)
      await expect(list.getByRole('img', { name: exact(viewer.t('common.offline')) })).toHaveCount(
        0,
      )
      // "(you)" marks the viewer's own row only.
      await expect(list.getByText(viewer.t('lobby.you'), { exact: true })).toHaveCount(1)
      await expect(
        list.getByRole('listitem').filter({ hasText: viewer.t('lobby.you') }),
      ).toContainText(viewer.label === 'host' ? host.name : viewer.label)

      // Invite: QR code image (rendered PNG) + room code.
      const qr = viewer.page.getByRole('img', { name: viewer.t('lobby.qrAlt', { code }) })
      await expect(qr).toBeVisible()
      await expect(qr).toHaveAttribute('src', /^data:image\/png;base64,/)
      await expect(viewer.page.getByText(viewer.t('lobby.room'))).toContainText(code)
    }

    // Only the host can start; everyone else waits for the host by name.
    await expect(
      host.page.getByRole('button', { name: exact(host.t('lobby.start')) }),
    ).toBeEnabled()
    for (const g of guests) {
      await expect(g.page.getByRole('button', { name: exact(g.t('lobby.start')) })).toHaveCount(0)
      await expect(g.page.getByText(g.t('lobby.waitingForHost', { name: host.name }))).toBeVisible()
    }
  })
})

test('host removes a player from the lobby; the removed device is told and the lists update', async ({
  table,
}) => {
  const { host, players } = await setupRoom(table, 2)
  const [, stays, kicked] = players
  if (!stays || !kicked) throw new Error('need 3 players')
  const t = host.t

  await lobbyPlayers(host)
    .getByRole('button', { name: t('lobby.playerActions', { name: kicked.name }) })
    .click()
  await host.page.getByRole('button', { name: exact(t('lobby.kick')) }).click()
  const dialog = host.page.getByRole('alertdialog')
  await expect(dialog).toContainText(t('lobby.kickConfirm', { name: kicked.name }))
  await dialog.getByRole('button', { name: exact(t('lobby.kick')) }).click()

  await expect(kicked.page.getByText(kicked.t('session.kicked'))).toBeVisible()
  for (const viewer of [host, stays]) {
    await expect(lobbyPlayers(viewer).getByRole('listitem')).toHaveCount(2)
    await expect(lobbyPlayers(viewer).getByText(kicked.name)).toHaveCount(0)
  }
  // Non-hosts get no player actions.
  await expect(
    lobbyPlayers(stays).getByRole('button', {
      name: t('lobby.playerActions', { name: host.name }),
    }),
  ).toHaveCount(0)
})
