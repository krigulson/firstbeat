import {
  expect,
  expectMyScore,
  expectScreen,
  findDj,
  playCorrectRound,
  setupRoom,
  startGame,
  test,
} from '../helpers/game'

test('winner takes DJ: the round winner (not the next seat) is announced and picks next round', async ({
  table,
}) => {
  // Seats follow join order: players[0] host, [1], [2]. Default rotation is winner_takes_dj.
  const { host, players } = await setupRoom(table, 2, { rounds: 2 })
  await startGame(host, players)

  // Make the guesser who is NOT next in seat order win, so round-robin would pick someone else.
  const round1 = await playCorrectRound(players, (dj) => {
    const d = players.indexOf(dj)
    const target = players[(d + 2) % players.length]
    if (!target) throw new Error('no target')
    return target
  })
  const { dj, winner } = round1
  const roundRobinNext = players[(players.indexOf(dj) + 1) % players.length]
  expect(winner).not.toBe(roundRobinNext)

  // Reveal names the next DJ.
  await expect(winner.page.getByText(winner.t('reveal.nextDjYou'))).toBeVisible()
  await expect(dj.page.getByText(dj.t('reveal.nextDj', { name: winner.name }))).toBeVisible()

  // Round 2: the winner is the DJ, the others wait for them.
  const round2 = await findDj(players)
  expect(round2.dj.name).toBe(winner.name)
  await expect(winner.page.getByText(winner.t('dj.pointsEarned', { n: 15 }, 15))).toBeVisible()
  await expect(winner.page.getByRole('heading', { name: winner.t('dj.youChoose') })).toBeVisible()
  for (const g of round2.guessers) {
    await expectScreen(g, 'waitDj')
    await expect(
      g.page.getByRole('heading', { name: g.t('dj.waitingTitle', { name: winner.name }) }),
    ).toBeVisible()
    await expect(g.page.getByText(g.t('game.round', { n: 2, total: 2 }))).toBeVisible()
    await expectMyScore(g, 0)
  }
})
