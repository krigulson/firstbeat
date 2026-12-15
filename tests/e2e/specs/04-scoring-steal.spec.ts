import {
  answerField,
  buzz,
  buzzer,
  expect,
  expectMyScore,
  expectScreen,
  findDj,
  pickTrack,
  setupRoom,
  startGame,
  submitAnswer,
  test,
} from '../helpers/game'

test('partial answer scores its criterion; the steal awards only what is left', async ({
  table,
}) => {
  // Criteria: title 10p + artist 5p (year off), automatic validation, stealing on (default).
  const { host, players } = await setupRoom(table, 2, { rounds: 2 })
  await startGame(host, players)
  const { dj, guessers } = await findDj(players)
  const [first, stealer] = guessers
  if (!first || !stealer) throw new Error('need two guessers')
  const track = await pickTrack(dj)

  // First buzzer is offered both criteria and answers only the title (correctly).
  await buzz(first)
  await expectScreen(first, 'answering')
  await expect(answerField(first, 'title')).toBeVisible()
  await expect(answerField(first, 'artist')).toBeVisible()
  await expect(answerField(first, 'year')).toHaveCount(0)
  await submitAnswer(first, { title: track.title })

  // STEAL: the buzzer reopens for the artist only.
  await expectScreen(stealer, 'listening')
  await expect(stealer.page.getByText(stealer.t('game.stealTitle'))).toBeVisible()
  await expect(stealer.page.getByText(stealer.t('game.stealEligible'))).toBeVisible()
  const chips = `${stealer.t('criteria.artist')} · ${stealer.t('common.pointsShort', { n: 5 })}`
  await expect(stealer.page.getByText(chips)).toBeVisible()
  await expect(stealer.page.getByText(`${stealer.t('criteria.title')} · `)).toHaveCount(0)
  // The first answerer may not buzz again (rebuzz after a wrong answer is off by default).
  await expectScreen(first, 'listening')
  await expect(buzzer(first)).toHaveAttribute('data-state', 'disabled')
  await expect(buzzer(first).getByRole('button')).toHaveAccessibleName(
    `${first.t('game.buzzLabel')}: ${first.t('game.buzzAlreadyBuzzed')}`,
  )
  await expectMyScore(first, 10)
  await expectMyScore(stealer, 0)
  // The DJ's criteria cards show the title as awarded to the first answerer.
  await expect(
    dj.page.locator('.fb-crit__card.is-awarded').getByRole('img', { name: first.name }),
  ).toBeVisible()

  // Stealer answers: only the artist field is offered — the awarded title cannot be re-won.
  await buzz(stealer)
  await expectScreen(stealer, 'answering')
  await expect(answerField(stealer, 'artist')).toBeVisible()
  await expect(answerField(stealer, 'title')).toHaveCount(0)
  await submitAnswer(stealer, { artist: track.artist })

  // Reveal: all criteria resolved, round points 10 + 5.
  await expectScreen(stealer, 'reveal')
  const reveal = stealer.page.locator('.fb-reveal')
  await expect(reveal.getByText(stealer.t('reveal.endReason.all_resolved'))).toBeVisible()
  await expect(
    reveal.locator('.fb-reveal__scorers li').filter({ hasText: first.name }),
  ).toContainText('+10p')
  await expect(
    reveal.locator('.fb-reveal__scorers li').filter({ hasText: stealer.name }),
  ).toContainText('+5p')

  // Totals persist into round 2. The first answerer won the round (10 > 5) and picks next
  // (winner takes DJ); the stealer waits with 5p, and the leaderboard agrees.
  await expectScreen(first, 'pick')
  await expect(first.page.getByText(first.t('dj.pointsEarned', { n: 10 }, 10))).toBeVisible()
  await expectScreen(stealer, 'waitDj')
  await expectMyScore(stealer, 5)
  const board = stealer.page.locator('.fb-wait__board')
  await expect(board.locator('.fb-lb__row').filter({ hasText: first.name })).toContainText('10p')
  await expect(board.locator('.fb-lb__row').filter({ hasText: stealer.name })).toContainText('5p')
  await expect(board.locator('.fb-lb__row').filter({ hasText: dj.name })).toContainText('0p')
})
