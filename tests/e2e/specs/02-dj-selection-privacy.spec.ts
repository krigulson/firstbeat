import { documentText, leakingPayloads, withoutOwnAnswerOptions } from '../helpers/privacy'
import {
  buzz,
  expect,
  expectScreen,
  expectTvPhase,
  findDj,
  searchAndPickTrack,
  setupRoom,
  startGame,
  submitAnswer,
  test,
  type Device,
} from '../helpers/game'

/** Secrets worth checking: the title always; the artist when it is long enough to be unambiguous. */
function secretsOf(track: { title: string; artist: string }): string[] {
  return [track.title, ...(track.artist.length >= 5 ? [track.artist] : [])]
}

async function expectNoTrackInDom(
  devices: readonly Device[],
  secrets: readonly string[],
  when: string,
): Promise<void> {
  for (const d of devices) {
    const text = await documentText(d.page)
    for (const s of secrets)
      expect(text.includes(s), `${d.label} DOM shows "${s}" during ${when}`).toBe(false)
  }
}

test('players auto-advance from the lobby; only the DJ ever sees the track before the reveal', async ({
  table,
}) => {
  const { code, host, players } = await setupRoom(table, 2)
  const tv = await table.tv(code)
  const urlsBefore = players.map((p) => p.page.url())

  await startGame(host, players)
  // Nobody navigated: the server's snapshots moved every device out of the lobby.
  expect(players.map((p) => p.page.url())).toEqual(urlsBefore)
  await expectTvPhase(tv, ['DJ_SELECTION', 'TRACK_SELECTION'])

  const { dj, guessers } = await findDj(players)
  for (const g of guessers) {
    await expect(
      g.page.getByRole('heading', { name: g.t('dj.waitingTitle', { name: dj.name }) }),
    ).toBeVisible()
    await expect(g.page.getByTestId('candidate')).toHaveCount(0)
  }
  await expect(tv.page.getByText(tv.t('tv.picking', { name: dj.name }))).toBeVisible()
  await expect(dj.page.getByRole('heading', { name: dj.t('dj.youChoose') })).toBeVisible()
  await expect(dj.page.getByTestId('candidate').first()).toBeVisible()

  // Search instead of a suggestion: deterministic, and this track's id is the longest in the
  // catalog (> 64 chars — it used to be rejected as INVALID_PAYLOAD).
  const track = await searchAndPickTrack(dj, 'Rocket Man', 'Rocket Man (I Think')
  const secrets = secretsOf(track)
  const watchers: Device[] = [...guessers, tv]
  await expectNoTrackInDom(watchers, secrets, 'track lock-in')

  // Through preparing → countdown → listening (the buzzer opens only now).
  for (const g of guessers) await expectScreen(g, ['preparing', 'countdown', 'listening'])
  await expectNoTrackInDom(watchers, secrets, 'preparing/countdown')
  for (const g of guessers) await expectScreen(g, 'listening')
  await expectTvPhase(tv, 'LISTENING')
  await expect(tv.page.getByText(tv.t('game.listen'))).toBeVisible()
  await expectNoTrackInDom(watchers, secrets, 'listening')

  const [answering, other] = guessers
  if (!answering || !other) throw new Error('need two guessers')
  await buzz(answering)
  await expectScreen(answering, 'answering')
  await expectScreen(other, 'waitAnswer')
  await expectTvPhase(tv, 'ANSWERING')
  await expectNoTrackInDom(watchers, secrets, 'answering')

  // Nothing a guesser or the TV received so far (WebSocket frames + polling responses) names the track.
  for (const d of watchers) {
    // The answering player may see their own six options (D-024); nothing else, and nobody else.
    const frames = d === answering ? withoutOwnAnswerOptions(d.wire.snapshot()) : d.wire.snapshot()
    const leaks = leakingPayloads(frames, secrets)
    expect(leaks, `${d.label} received hidden track data before the reveal`).toEqual([])
    expect(d.wire.count, `${d.label} captured traffic`).toBeGreaterThan(0)
  }

  await submitAnswer(answering, { title: track.title, artist: track.artist })

  // Reveal: everyone (TV included) now sees the song.
  for (const d of [...players, tv]) {
    await expect(
      d.page.getByRole('heading', { name: track.title, exact: true }),
      `${d.label} reveal`,
    ).toBeVisible()
  }
  // The capture is not vacuous: the reveal snapshot carried the title to the guessers.
  expect(leakingPayloads(other.wire.snapshot(), [track.title]).length).toBeGreaterThan(0)
})
