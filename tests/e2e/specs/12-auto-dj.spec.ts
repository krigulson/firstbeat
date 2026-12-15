import {
  buzz,
  expect,
  expectBuzzerReady,
  expectScreen,
  screenOf,
  setupRoom,
  test,
  unlockSoundIfAsked,
} from '../helpers/game'

test('Auto DJ: the game picks the song and every player, the host included, can buzz', async ({
  table,
}) => {
  const { host, players } = await setupRoom(table, 2, { rounds: 1, autoDj: true })
  await unlockSoundIfAsked(host)
  const start = host.page.getByRole('button', { name: host.t('lobby.start'), exact: true })
  await expect(start).toBeEnabled()
  await start.click()

  // Nobody gets the DJ's song picker: the game chooses, and all three buzzers open.
  for (const p of players) {
    await expectBuzzerReady(p, 30_000)
    expect(await screenOf(p)).not.toBe('pick')
  }
  await expect(host.page.getByText(host.t('game.youAreDj'))).toHaveCount(0)

  await buzz(host)
  await expectScreen(host, 'answering')
  for (const p of players.slice(1)) await expectScreen(p, ['locked', 'waitAnswer'])
})
