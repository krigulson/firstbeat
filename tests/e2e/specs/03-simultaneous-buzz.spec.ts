import {
  expect,
  expectBuzzerReady,
  expectScreen,
  expectTvPhase,
  findDj,
  pickTrack,
  pressBuzzer,
  screenOf,
  setupRoom,
  startGame,
  test,
  type Player,
} from '../helpers/game'

test('three players buzz at the same moment: exactly one answers, everyone sees who it was', async ({
  table,
}) => {
  const { code, host, players } = await setupRoom(table, 3)
  const tv = await table.tv(code)
  await startGame(host, players)
  const { dj, guessers } = await findDj(players)
  expect(guessers).toHaveLength(3)
  await pickTrack(dj)

  for (const g of guessers) await expectBuzzerReady(g)
  // All three presses are dispatched concurrently; the server arbitrates by receive order.
  await Promise.all(guessers.map((g) => pressBuzzer(g)))

  let winner: Player | undefined
  await expect
    .poll(
      async () => {
        const screens = await Promise.all(guessers.map(screenOf))
        const answering = guessers.filter((_, i) => screens[i] === 'answering')
        winner = answering.length === 1 ? answering[0] : undefined
        return {
          answering: answering.length,
          waiting: screens.filter((s) => s === 'waitAnswer').length,
        }
      },
      { message: 'one answering screen, two waiting screens', timeout: 10_000 },
    )
    .toEqual({ answering: 1, waiting: 2 })
  if (!winner) throw new Error('no winner')
  const theWinner = winner

  // Stays that way (no second "answering" screen shows up later).
  await expect(
    theWinner.page.getByRole('heading', { name: theWinner.t('answer.yourTurn') }),
  ).toBeVisible()
  for (const p of players.filter((p) => p !== theWinner)) {
    await expectScreen(p, 'waitAnswer')
    await expect(
      p.page.getByRole('heading', { name: p.t('game.waitingForAnswer', { name: theWinner.name }) }),
    ).toBeVisible()
  }
  await expectTvPhase(tv, 'ANSWERING')
  await expect(tv.page.getByText(tv.t('tv.answering', { name: theWinner.name }))).toBeVisible()
  expect(await Promise.all(guessers.map(screenOf))).toEqual(
    guessers.map((g) => (g === theWinner ? 'answering' : 'waitAnswer')),
  )
})
