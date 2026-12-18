import { escapeRegExp } from '../helpers/i18n'
import {
  buzz,
  expect,
  expectScreen,
  findDj,
  pickTrack,
  setupRoom,
  startGame,
  submitAnswer,
  test,
} from '../helpers/game'

test('"Minu järjekord": a player queues a song while waiting and picks it on their own DJ turn', async ({ table }) => {
  const { host, players } = await setupRoom(table, 2, { rounds: 2 })
  await startGame(host, players)
  const { dj, guessers } = await findDj(players)
  const [queuer] = guessers
  if (!queuer) throw new Error('no guesser')

  // While the DJ picks, the queuer opens "Minu järjekord", searches and adds a song.
  await expectScreen(queuer, 'waitDj')
  await queuer.page.getByTestId('open-queue').click()
  const sheet = queuer.page.getByTestId('queue-sheet')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('searchbox').fill('love')
  const add = sheet.getByTestId('queue-add').first()
  await expect(add).toBeEnabled({ timeout: 10_000 })
  const addLabel = (await add.getAttribute('aria-label')) ?? ''
  const queuedTitle = addLabel.replace(queuer.t('queue.add', { title: '' }), '').split(' — ')[0]!.trim()
  await add.click()
  await expect(sheet.getByRole('list', { name: queuer.t('queue.title') })).toContainText(queuedTitle)
  await queuer.page.keyboard.press('Escape')

  // The queuer wins the round (winner takes DJ) …
  const track = await pickTrack(dj)
  await buzz(queuer)
  await submitAnswer(queuer, { title: track.title, artist: track.artist })

  // … and on their DJ turn the queued song is waiting at the top.
  await expectScreen(queuer, 'pick', 30_000)
  const mine = queuer.page.getByTestId('dj-queue')
  await expect(mine).toContainText(queuedTitle)
  await mine.getByRole('button').first().click()
  await queuer.page.getByRole('button', { name: queuer.t('dj.confirm'), exact: true }).click()
  // The queued song is locked in and the round goes on to play it.
  await expectScreen(queuer, ['preparing', 'countdown', 'listening'], 20_000)
  const menuName = new RegExp(`^(${escapeRegExp(queuer.t('common.menu'))}|${escapeRegExp(queuer.t('host.controls'))})$`)
  await queuer.page.getByRole('button', { name: menuName }).click()
  await expect(queuer.page.getByRole('button', { name: queuer.t('queue.open') })).toBeVisible()
})
