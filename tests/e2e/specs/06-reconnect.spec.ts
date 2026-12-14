import { exact } from '../helpers/i18n'
import { WireCapture } from '../helpers/privacy'
import {
  buzz,
  expect,
  expectMyScore,
  expectScreen,
  findDj,
  lobbyPlayers,
  pickTrack,
  setupRoom,
  startGame,
  submitAnswer,
  answerField,
  test,
  type Player,
  type Table,
} from '../helpers/game'

/** Closes the player's tab (socket drops), then opens /room/<code> again with the same storage. */
async function closeTab(player: Player): Promise<void> {
  await player.page.close()
}

async function reopen(table: Table, player: Player, code: string): Promise<Player> {
  const page = await player.context.newPage()
  table.watch(`${player.label} (reopened)`, page)
  const reopened: Player = { ...player, page, wire: new WireCapture(page) }
  await page.goto(`/room/${code}`)
  await expect(page).toHaveURL(new RegExp(`/room/${code}$`))
  return reopened
}

function presence(viewer: Player, of: Player) {
  return lobbyPlayers(viewer).getByRole('listitem').filter({ hasText: of.name })
}

test('a player who drops out resumes the current state with the same identity and score', async ({
  table,
}) => {
  const { code, host, players } = await setupRoom(table, 2, { rounds: 2, answerSec: 15 })

  // ── lobby: offline dot while the tab is closed, back online after reopening ──
  let late = players[2]
  if (!late) throw new Error('need 3 players')
  await closeTab(late)
  await expect(
    presence(host, late).getByRole('img', { name: exact(host.t('common.offline')) }),
  ).toBeVisible()
  late = await reopen(table, late, code)
  await expectScreen(late, 'lobby')
  await expect(
    presence(host, late).getByRole('img', { name: exact(host.t('common.online')) }),
  ).toBeVisible()
  await expect(lobbyPlayers(late).getByRole('listitem')).toHaveCount(3) // same seat, no duplicate player
  await expect(presence(late, late)).toContainText(late.t('lobby.you'))
  players[2] = late

  // ── mid-round: drop during track selection, come back while the clip plays ──
  await startGame(host, players)
  const { dj, guessers } = await findDj(players)
  // Keep the host (demo sound device) connected; drop a guesser that is not the host.
  const dropIndex = players.findIndex((p) => p !== host && p !== dj)
  let dropped = players[dropIndex]
  if (!dropped) throw new Error('no guesser to drop')
  await closeTab(dropped)
  const track = await pickTrack(dj)
  const stayed = guessers.find((g) => g.name !== dropped?.name)
  if (!stayed) throw new Error('no other guesser')
  await expectScreen(stayed, 'listening')

  dropped = await reopen(table, dropped, code)
  await expectScreen(dropped, ['countdown', 'listening'])
  await expect(dropped.page.getByText(dropped.t('game.round', { n: 1, total: 2 }))).toBeVisible()
  await expectMyScore(dropped, 0)

  // Still eligible after reconnecting: buzzes and gets the answer screen.
  await buzz(dropped)
  await expectScreen(dropped, 'answering')
  await answerField(dropped, 'title').fill('typed before the reload')

  // Reload in the middle of answering: the private answer state comes back with the snapshot.
  await dropped.page.reload()
  await expectScreen(dropped, 'answering')
  await expect(
    dropped.page.getByRole('heading', { name: dropped.t('answer.yourTurn') }),
  ).toBeVisible()
  await submitAnswer(dropped, { title: track.title, artist: track.artist })

  await expectScreen(dropped, ['validation', 'reveal'])
  await expect(dropped.page.getByRole('heading', { name: track.title, exact: true })).toBeVisible()
  await expectMyScore(dropped, 15)
})
