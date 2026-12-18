import { buzz, expect, expectScreen, findDj, pickTrack, setupRoom, startGame, test } from '../helpers/game'

test('"Ütle valjusti": the answer is said out loud and the others vote it right at the reveal', async ({ table }) => {
  const { host, players } = await setupRoom(table, 2, { rounds: 1, answerStyle: 'aloud' })
  await startGame(host, players)
  const { dj, guessers } = await findDj(players)
  await pickTrack(dj)
  const [answerer, other] = guessers
  if (!answerer || !other) throw new Error('need two guessers')

  await buzz(answerer)
  await expectScreen(answerer, 'answering')
  // No typing: the phone asks to say it out loud and offers "Valmis".
  await expect(answerer.page.getByTestId('answer-aloud')).toBeVisible()
  await expect(answerer.page.getByRole('textbox')).toHaveCount(0)
  await expect(other.page.getByText(other.t('game.waitingForAloud', { name: answerer.name }))).toBeVisible()
  await answerer.page.getByRole('button', { name: answerer.t('answer.aloudDone') }).click()

  // Straight to the reveal (no steal): one vote per criterion for everybody else.
  await expectScreen(other, 'reveal')
  const votes = other.page.getByTestId('answer-vote')
  await expect(votes.first()).toBeVisible()
  const titleVote = votes.filter({ hasText: other.t('votes.aloud.title', { name: answerer.name }) })
  await expect(titleVote).toBeVisible()
  await titleVote.getByRole('button', { name: new RegExp(other.t('votes.yes')) }).click()
  await dj.page
    .getByTestId('answer-vote')
    .filter({ hasText: dj.t('votes.aloud.title', { name: answerer.name }) })
    .getByRole('button', { name: new RegExp(dj.t('votes.yes')) })
    .click()
  // Everyone voted on the title → decided at once: right, +10 for the answerer.
  await expect(titleVote).toContainText(other.t('votes.accepted', { n: 10 }))
  // The answerer cannot vote on their own answer.
  await expect(answerer.page.getByTestId('answer-vote').first().getByRole('button')).toHaveCount(0)
})
