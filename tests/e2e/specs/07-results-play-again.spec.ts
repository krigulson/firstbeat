import { exact } from '../helpers/i18n'
import {
  expect,
  expectMyScore,
  expectScreen,
  findDj,
  lobbyPlayers,
  pickTrack,
  playCorrectRound,
  setupRoom,
  startGame,
  test,
  type Player,
} from '../helpers/game'

function podium(p: Player) {
  return p.page.getByRole('list', { name: p.t('results.podium') })
}

test('final results podium, Play Again in the same room, End Game and Return to Lobby', async ({
  table,
}) => {
  const { code, host, players } = await setupRoom(table, 2, { rounds: 1 })
  await startGame(host, players)
  const { winner } = await playCorrectRound(players)

  // ── GAME_COMPLETE after the only round ──
  for (const p of players) {
    await expectScreen(p, 'final', 20_000)
    await expect(p.page.getByRole('heading', { level: 1 })).toHaveText(
      p === winner ? p.t('results.youWin') : p.t('results.winnerIs', { name: winner.name }),
    )
    await expect(p.page.getByText(p.t('results.roundsPlayed', { n: 1 }, 1))).toBeVisible()
    const steps = podium(p).getByRole('listitem')
    await expect(steps).toHaveCount(3)
    await expect(steps.filter({ hasText: winner.name })).toContainText(
      p.t('common.pointsShort', { n: 15 }),
    )
    await expect(steps.filter({ hasText: winner.name })).toContainText(p.t('common.rank', { n: 1 }))
    for (const other of players.filter((o) => o !== winner)) {
      await expect(steps.filter({ hasText: other.name })).toContainText(
        p.t('common.pointsShort', { n: 0 }),
      )
    }
    if (p === host) {
      await expect(
        p.page.getByRole('button', { name: exact(p.t('results.playAgain')) }),
      ).toBeVisible()
      await expect(
        p.page.getByRole('button', { name: exact(p.t('results.returnToLobby')) }),
      ).toBeVisible()
    } else {
      await expect(p.page.getByText(p.t('results.waitingForHost'))).toBeVisible()
      await expect(
        p.page.getByRole('button', { name: exact(p.t('results.playAgain')) }),
      ).toHaveCount(0)
    }
  }

  // ── Play Again: a new game in the same room, scores reset ──
  await host.page.getByRole('button', { name: exact(host.t('results.playAgain')) }).click()
  const game2 = await findDj(players)
  for (const p of players) await expect(p.page).toHaveURL(new RegExp(`/room/${code}$`))
  for (const g of game2.guessers) {
    await expectMyScore(g, 0)
    await expect(g.page.getByText(g.t('game.round', { n: 1, total: 1 }))).toBeVisible()
  }

  // ── Host ends the game from the in-game menu (once the track is locked, so the header is up) ──
  await pickTrack(game2.dj)
  await expectScreen(host, ['preparing', 'countdown', 'listening'])
  await host.page.getByRole('button', { name: host.t('host.controls') }).click()
  await host.page.getByRole('button', { name: exact(host.t('host.endGame')) }).click()
  const dialog = host.page.getByRole('alertdialog')
  await expect(dialog).toContainText(host.t('host.endConfirm'))
  await dialog.getByRole('button', { name: exact(host.t('host.endGame')) }).click()
  for (const p of players) await expectScreen(p, 'final')

  // ── Return to Lobby: same room, same players, ready to start again ──
  await host.page.getByRole('button', { name: exact(host.t('results.returnToLobby')) }).click()
  for (const p of players) {
    await expectScreen(p, 'lobby')
    await expect(p.page).toHaveURL(new RegExp(`/room/${code}$`))
    await expect(lobbyPlayers(p).getByRole('listitem')).toHaveCount(3)
  }
  await expect(host.page.getByRole('button', { name: exact(host.t('lobby.start')) })).toBeEnabled()
})
