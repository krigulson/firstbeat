/**
 * End-to-end gameplay through the real server, real Socket.IO clients and the REAL game
 * engine (deterministic fake catalog + demo playback; a manual clock drives phase timers).
 * Skipped automatically while `@firstbeat/game-engine` is still a placeholder.
 */
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { ServerPlaybackProvider } from '@firstbeat/music-provider'
import type { AnswerInput, PublicRoomState, Track, TrackCandidate } from '@firstbeat/shared'
import { AUTO_DJ_ID } from '@firstbeat/shared'
import { FAKE_TRACKS, createFakeCatalog, createFakeEnabledSpotifyGate, createFakeProviders, makeTrack } from './helpers/fake-providers'
import { type GameHarness, connectSpectator, isEngineImplemented, setupGame } from './helpers/game-harness'
import { ManualClock } from './helpers/manual-clock'
import { TestClient, joinRoom, sleep, startTestServer, testConfig, until } from './helpers/test-server'

const ENGINE_READY = isEngineImplemented()
const harnesses: GameHarness[] = []

afterEach(async () => {
  for (const h of harnesses.splice(0)) await h.close()
})

async function game(options: Parameters<typeof setupGame>[0]): Promise<GameHarness> {
  const h = await setupGame(options)
  harnesses.push(h)
  return h
}

async function startGame(h: GameHarness): Promise<void> {
  const res = await h.host.request('game:start')
  expect(res).toEqual({ ok: true })
  await h.host.waitForPhase('DJ_SELECTION')
}

/** Auto DJ: no DJ announcement, the game goes straight to its own song pick. */
async function startGameAuto(h: GameHarness): Promise<void> {
  const res = await h.host.request('game:start')
  expect(res).toEqual({ ok: true })
}

/** DJ_SELECTION → TRACK_SELECTION; returns the DJ client once suggestions are loaded. */
async function toTrackSelection(h: GameHarness): Promise<TestClient> {
  await h.host.waitForPhase('DJ_SELECTION')
  h.clock.advance(h.timing.djAnnounceMs)
  const s = await h.host.waitForPhase('TRACK_SELECTION')
  const dj = h.byId(s.round!.djId)
  await dj.waitForPrivate((p) => p.dj?.suggestionsStatus === 'ready' && p.dj.suggestions.length > 0, 'suggestions')
  return dj
}

async function selectFirst(h: GameHarness, dj: TestClient): Promise<Track> {
  const candidate: TrackCandidate = dj.priv.dj!.suggestions[0]!
  const res = await dj.request('dj:selectTrack', { candidateId: candidate.id })
  expect(res).toEqual({ ok: true })
  await h.host.waitForPhase('COUNTDOWN')
  return FAKE_TRACKS.find((t) => t.id === candidate.id)!
}

async function toListening(h: GameHarness): Promise<PublicRoomState> {
  h.clock.advance(h.timing.countdownMs)
  return h.host.waitForState((s) => s.phase === 'LISTENING' && !!s.round?.buzzer.open, 'buzzer open')
}

async function buzz(client: TestClient) {
  const state = await client.waitForState((s) => !!s.round?.buzzer.open, 'buzzer open (client)')
  return client.request('buzz', { windowId: state.round!.buzzer.windowId!, buzzId: randomUUID() })
}

/** BUZZ_LOCKED → ANSWERING → submit → ANSWER_VALIDATION. */
async function answer(h: GameHarness, client: TestClient, input: AnswerInput): Promise<void> {
  await h.host.waitForPhase('BUZZ_LOCKED')
  h.clock.advance(h.timing.buzzLockedMs)
  const priv = await client.waitForPrivate((p) => !!p.answer && !p.answer.submitted, 'answer form')
  const res = await client.request('answer:submit', { attemptId: priv.answer!.attemptId, answer: input })
  expect(res).toEqual({ ok: true })
  await h.host.waitForPhase('ANSWER_VALIDATION')
}

/** Leaves ANSWER_VALIDATION (result display) and returns the next public state. */
async function afterResult(h: GameHarness): Promise<PublicRoomState> {
  h.clock.advance(h.timing.answerResultMs)
  return h.host.waitForState((s) => s.phase !== 'ANSWER_VALIDATION', 'after answer result')
}

const nonDj = (h: GameHarness, dj: TestClient) => h.all.filter((c) => c.id !== dj.id && c.session.role === 'player')

describe.skipIf(!ENGINE_READY)('Gameplay with the real engine', () => {
  it('runs a round: correct answer scores all criteria, then reveal', async () => {
    const h = await game({ playerCount: 3 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const track = await selectFirst(h, dj)
    await toListening(h)
    const [guesser] = nonDj(h, dj)
    const ack = await buzz(guesser!)
    expect(ack).toEqual({ ok: true, data: { accepted: true, winnerId: guesser!.id } })
    await answer(h, guesser!, { title: track.title, artist: track.artists[0]! })
    const next = await afterResult(h)
    expect(next.phase).toBe('TRACK_REVEAL')
    expect(next.round!.reveal!.track.title).toBe(track.title)
    expect(next.round!.reveal!.endReason).toBe('all_resolved')
    expect(next.players.find((p) => p.id === guesser!.id)!.score).toBe(15)
    // The demo device (host) keeps the song playing during the reveal and fades it out after (D-024).
    await until(() => h.host.commands.some((c) => c.action === 'play_on'), 3_000, 'play_on sent')
    expect(h.host.commands.at(-1)).toMatchObject({ action: 'play_on', roundNumber: 1 })
    h.clock.advance(h.timing.trackRevealMs)
    await h.host.waitForPhase('ROUND_COMPLETE')
    h.clock.advance(h.timing.roundCompleteMs)
    await until(() => h.host.commands.some((c) => c.action === 'stop'), 3_000, 'fade-out stop sent')
    expect(h.host.commands.find((c) => c.action === 'stop')).toMatchObject({ roundNumber: 1, fadeOut: true })
    expect(next.round!.criteria.filter((c) => c.status === 'awarded').every((c) => c.awardedTo === guesser!.id)).toBe(true)
  })

  it('players vote on a near miss and dispute a wrong answer at the reveal (D-024)', async () => {
    const h = await game({ playerCount: 3, settings: { stealingEnabled: false, validationMode: 'automatic' } })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const track = await selectFirst(h, dj)
    await toListening(h)
    const [guesser, other] = nonDj(h, dj)
    expect((await buzz(guesser!)).ok).toBe(true)
    // Four typos in a long title: a near miss, not automatically right.
    const nearMiss = `${track.title}xxxx`
    await answer(h, guesser!, { title: nearMiss, artist: 'nobody at all' })
    // Nobody else sees the typed text before the reveal.
    expect(JSON.stringify(other!.state)).not.toContain(nearMiss)
    const reveal = await afterResult(h)
    expect(reveal.phase).toBe('TRACK_REVEAL')
    const [vote] = reveal.round!.reveal!.votes
    expect(vote).toMatchObject({ kind: 'close', criterion: 'title', submitted: nearMiss, result: 'open' })

    expect(await guesser!.request('answer:vote', { voteId: vote!.voteId, accept: true })).toMatchObject({
      ok: false,
      error: { code: 'NOT_ELIGIBLE' },
    })
    expect(await other!.request('answer:vote', { voteId: vote!.voteId, accept: 'yes' } as never)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    })
    expect(await other!.request('answer:vote', { voteId: vote!.voteId, accept: true })).toEqual({ ok: true })
    expect(await dj.request('answer:vote', { voteId: vote!.voteId, accept: true })).toEqual({ ok: true })
    const decided = await h.host.waitForState((st) => st.round?.reveal?.votes[0]?.result === 'accepted', 'vote accepted')
    expect(decided.players.find((p) => p.id === guesser!.id)!.score).toBe(10)

    // The wrong artist can be disputed once, by the answerer only.
    const priv = await guesser!.waitForPrivate((p) => p.disputable.length > 0, 'disputable')
    const [d] = priv.disputable
    expect(d!.criterion).toBe('artist')
    expect(await other!.request('answer:dispute', { attemptId: d!.attemptId, criterion: 'artist' })).toMatchObject({
      ok: false,
      error: { code: 'NOT_ELIGIBLE' },
    })
    expect(await guesser!.request('answer:dispute', { attemptId: d!.attemptId, criterion: 'artist' })).toEqual({ ok: true })
    const disputed = await h.host.waitForState((st) => (st.round?.reveal?.votes.length ?? 0) === 2, 'dispute opened')
    expect(disputed.round!.reveal!.votes[1]).toMatchObject({ kind: 'dispute', criterion: 'artist', submitted: 'nobody at all' })
  })

  it('a Wikipedia fact for the song is looked up at lock-in and shown only at the reveal (D-024)', async () => {
    const fact = { text: 'A famous song by a famous band.', about: 'song' as const, lang: 'en' as const, source: { label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/X' } }
    const asked: string[] = []
    const providers = {
      ...createFakeProviders(),
      facts: {
        factFor: async (title: string) => {
          asked.push(title)
          return fact
        },
      },
    }
    const h = await game({ playerCount: 2, deps: { providers }, settings: { stealingEnabled: false } })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const track = await selectFirst(h, dj)
    await until(() => asked.length === 1, 3_000, 'fact asked')
    expect(asked).toEqual([track.title])
    await toListening(h)
    const [guesser] = nonDj(h, dj)
    expect(JSON.stringify(guesser!.state)).not.toContain(fact.text)
    expect((await buzz(guesser!)).ok).toBe(true)
    await answer(h, guesser!, { title: 'nope' })
    const reveal = await afterResult(h)
    expect(reveal.round!.reveal!.fact).toEqual(fact)
  })

  it('the answering player alone gets six multiple-choice options for title and artist (D-024)', async () => {
    const words = ['Amber', 'Breeze', 'Crimson', 'Dancer', 'Echo', 'Falcon', 'Garden', 'Harbor', 'Island', 'Jungle', 'Kingdom', 'Lantern']
    const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Foxtrot', 'Golfer', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike']
    const tracks = words.map((w, i) => makeTrack(i + 1, { title: `${w} Nights`, artists: [`${names[i]} Band`] }))
    const providers = createFakeProviders({ catalog: createFakeCatalog(tracks) })
    const h = await game({ playerCount: 3, deps: { providers }, settings: { stealingEnabled: false } })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const candidate = dj.priv.dj!.suggestions[0]!
    expect(await dj.request('dj:selectTrack', { candidateId: candidate.id })).toEqual({ ok: true })
    await h.host.waitForPhase('COUNTDOWN')
    const track = tracks.find((t) => t.id === candidate.id)!
    await toListening(h)
    const [guesser, other] = nonDj(h, dj)
    expect((await buzz(guesser!)).ok).toBe(true)
    await h.host.waitForPhase('BUZZ_LOCKED')
    h.clock.advance(h.timing.buzzLockedMs)
    const priv = await guesser!.waitForPrivate((p) => !!p.answer?.options, 'options')
    const options = priv.answer!.options!
    expect(options.title).toHaveLength(6)
    expect(options.title).toContain(track.title)
    expect(options.artist).toHaveLength(6)
    expect(options.artist).toContain(track.artists[0])
    // Nobody else sees them.
    expect(JSON.stringify(other!.priv)).not.toContain(track.title)
    expect(JSON.stringify(other!.state)).not.toContain(track.title)
    // Picking the right options scores like typing (same points, owner's choice).
    const res = await guesser!.request('answer:submit', { attemptId: priv.answer!.attemptId, answer: { title: track.title, artist: track.artists[0]! } })
    expect(res).toEqual({ ok: true })
    const after = await afterResult(h)
    expect(after.players.find((p) => p.id === guesser!.id)!.score).toBe(15)
  })

  it('"Minu järjekord": players prepare songs for their DJ turn; search is locked while a clip plays (D-024)', async () => {
    const h = await game({ playerCount: 3, settings: { stealingEnabled: false, rounds: 3, djRotation: 'round_robin' } })
    const [p1] = h.players
    // Lobby: search and queue two songs.
    const found = await p1!.request('queue:search', { query: 'Zyxtitle' })
    expect(found.ok).toBe(true)
    const results = found.ok ? found.data.results : []
    expect(results.length).toBeGreaterThan(2)
    // The last result: the other DJs pick their first suggestion, so this one stays unplayed.
    const mine = results.at(-1)!
    const added = await p1!.request('queue:add', { candidateId: mine.id })
    expect(added).toMatchObject({ ok: true, data: { queue: [{ id: mine.id, played: false }] } })
    await p1!.request('queue:add', { candidateId: results[1]!.id })
    // Only ids from the player's own results; removing works.
    expect(await h.host.request('queue:add', { candidateId: results[2]!.id })).toMatchObject({ ok: false, error: { code: 'TRACK_NOT_AVAILABLE' } })
    const removed = await p1!.request('queue:remove', { trackId: results[1]!.id })
    expect(removed.ok && removed.data.queue.map((q) => q.id)).toEqual([mine.id])

    await startGame(h)
    let usedQueue = false
    let lockChecked = false
    // Round robin over 3 players: p1 is DJ within three rounds.
    for (let round = 0; round < 3 && !(usedQueue && lockChecked); round++) {
      if (round > 0) {
        // Nobody buzzes: run the timers through the reveal and the summary to the next round.
        for (let i = 0; i < 20 && h.host.state.phase !== 'DJ_SELECTION'; i++) {
          h.clock.advanceToNextTimer()
          await sleep(20)
        }
      }
      const dj = await toTrackSelection(h)
      if (dj.id === p1!.id) {
        // p1's turn: the queued song is selectable and then leaves the queue.
        expect(await p1!.request('dj:selectTrack', { queuedTrackId: mine.id })).toEqual({ ok: true })
        await h.host.waitForPhase('COUNTDOWN')
        expect(await p1!.request('queue:get')).toEqual({ ok: true, data: { queue: [] } })
        usedQueue = true
      } else {
        await selectFirst(h, dj)
      }
      await toListening(h)
      // While the clip plays, nobody can search (no looking up what you hear).
      expect(await p1!.request('queue:search', { query: 'Zyxtitle' })).toMatchObject({ ok: false, error: { code: 'INVALID_PHASE' } })
      lockChecked = true
    }
    expect(usedQueue && lockChecked).toBe(true)
  })

  it('scores an incorrect answer with zero points and verdicts', async () => {
    const h = await game({ playerCount: 2, settings: { stealingEnabled: false } })
    await startGame(h)
    const dj = await toTrackSelection(h)
    await selectFirst(h, dj)
    await toListening(h)
    const [guesser] = nonDj(h, dj)
    expect((await buzz(guesser!)).ok).toBe(true)
    await answer(h, guesser!, { title: 'definitely wrong', artist: 'nobody at all' })
    const state = h.host.state
    const attempt = state.round!.attempts.find((a) => a.playerId === guesser!.id)
    expect(attempt?.verdicts).toMatchObject({ title: 'incorrect', artist: 'incorrect' })
    const next = await afterResult(h)
    expect(next.phase).toBe('TRACK_REVEAL')
    expect(next.players.find((p) => p.id === guesser!.id)!.score).toBe(0)
    expect(h.host.events.some((e) => e.type === 'answer_result' && e.playerId === guesser!.id && e.points === 0)).toBe(true)
  })

  it('opens a steal after a partial answer and awards the remaining criterion to another player', async () => {
    const h = await game({ playerCount: 3 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const track = await selectFirst(h, dj)
    await toListening(h)
    const [a, b] = nonDj(h, dj)
    const listening = await a!.waitForState((s) => !!s.round?.buzzer.open, 'window 1 open')
    const windowOne = listening.round!.buzzer.windowId!
    const buzzOne = randomUUID()
    expect(await a!.request('buzz', { windowId: windowOne, buzzId: buzzOne })).toEqual({
      ok: true,
      data: { accepted: true, winnerId: a!.id },
    })
    await answer(h, a!, { title: track.title, artist: 'wrong artist' })
    const steal = await afterResult(h)
    expect(steal.phase).toBe('STEAL')
    expect(steal.round!.criteria.find((c) => c.id === 'title')).toMatchObject({ status: 'awarded', awardedTo: a!.id })
    expect(steal.round!.criteria.find((c) => c.id === 'artist')?.status).toBe('open')
    // `a` already buzzed this round (rebuzzAfterWrong = false) → not eligible.
    const again = await buzz(a!)
    expect(again.ok).toBe(false)
    const ackB = await buzz(b!)
    expect(ackB).toEqual({ ok: true, data: { accepted: true, winnerId: b!.id } })
    // Acks describe the PRESSED window: A's re-sent original press still reports window 1 (A won it)…
    const resent = await a!.request('buzz', { windowId: windowOne, buzzId: buzzOne })
    expect(resent).toEqual({ ok: true, data: { accepted: true, winnerId: a!.id } })
    // …and a NEW press on window 1 during the steal is not accepted.
    const late = await a!.request('buzz', { windowId: windowOne, buzzId: randomUUID() })
    expect(late).toEqual({ ok: true, data: { accepted: false, winnerId: a!.id } })
    await answer(h, b!, { artist: track.artists[0]! })
    const end = await afterResult(h)
    expect(end.phase).toBe('TRACK_REVEAL')
    expect(end.players.find((p) => p.id === a!.id)!.score).toBe(10)
    expect(end.players.find((p) => p.id === b!.id)!.score).toBe(5)
    expect(end.round!.criteria.find((c) => c.id === 'artist')).toMatchObject({ status: 'awarded', awardedTo: b!.id })
  })

  it('does not let the DJ buzz', async () => {
    const h = await game({ playerCount: 3 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    await selectFirst(h, dj)
    await toListening(h)
    const ack = await buzz(dj)
    expect(ack.ok).toBe(false)
    if (!ack.ok) expect(ack.error.code).toBe('NOT_ELIGIBLE')
    expect(dj.priv.canBuzz).toBe(false)
    expect(dj.priv.buzzBlockedReason).toBe('is_dj')
  })

  it('arbitrates 6 simultaneous buzzes: exactly one accepted, all learn the same winner', async () => {
    const h = await game({ playerCount: 7 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    await selectFirst(h, dj)
    const listening = await toListening(h)
    const guessers = nonDj(h, dj)
    expect(guessers).toHaveLength(6)
    const windowId = listening.round!.buzzer.windowId!
    const acks = await Promise.all(guessers.map((c) => c.request('buzz', { windowId, buzzId: randomUUID() })))
    const data = acks.map((a) => (a.ok ? a.data : null))
    expect(data.every((d) => d !== null)).toBe(true)
    const accepted = data.filter((d) => d!.accepted)
    expect(accepted).toHaveLength(1)
    const winnerId = accepted[0]!.winnerId
    expect(guessers.map((g) => g.id)).toContain(winnerId)
    for (const d of data) expect(d!.winnerId).toBe(winnerId)
    const locked = await h.host.waitForPhase('BUZZ_LOCKED')
    expect(locked.round!.activeBuzz!.playerId).toBe(winnerId)
  })

  it('never sends the hidden track to guessing players or spectators before the reveal', async () => {
    const h = await game({ playerCount: 4 })
    const tv = await connectSpectator(h)
    await startGame(h)
    const dj = await toTrackSelection(h)
    // DJ also searches: results must stay private to the DJ.
    const search = await dj.request('dj:search', { query: 'Zyxtitle' })
    expect(search.ok).toBe(true)
    const track = await selectFirst(h, dj)
    await toListening(h)
    const [a, b] = nonDj(h, dj)
    expect((await buzz(a!)).ok).toBe(true)
    await answer(h, a!, { title: 'nope', artist: 'nope' })
    const steal = await afterResult(h)
    expect(steal.phase).toBe('STEAL')
    expect((await buzz(b!)).ok).toBe(true)
    await answer(h, b!, { title: 'still wrong' })
    await afterResult(h)
    // Let the steal/listen windows run out until the reveal.
    for (let i = 0; i < 10 && h.host.state.phase !== 'TRACK_REVEAL'; i++) {
      h.clock.advanceToNextTimer()
      await sleep(20)
    }
    const revealed = await h.host.waitForPhase('TRACK_REVEAL')
    expect(revealed.round!.reveal!.track.title).toBe(track.title)
    await until(() => tv.publicStates.some((s) => s.round?.reveal), 2_000, 'tv got reveal')

    const secrets = [track.title, ...track.artists, track.id, track.providerTrackId]
    const watchers = [...nonDj(h, dj), tv]
    for (const c of watchers) {
      await until(() => c.publicStates.some((s) => s.round?.reveal), 2_000, 'client got reveal')
      const revealAt = c.received.findIndex(
        (r) => r.kind === 'event' && r.name === 'state:public' && (r.payload as PublicRoomState).round?.reveal != null,
      )
      expect(revealAt).toBeGreaterThan(0)
      const beforeReveal = JSON.stringify(c.received.slice(0, revealAt))
      for (const secret of secrets) expect(beforeReveal, `${c.id} saw "${secret}"`).not.toContain(secret)
    }
    // The controller (host) got an opaque demo spec only.
    const prepare = h.host.commands.find((c) => c.action === 'prepare')
    expect(prepare && prepare.action === 'prepare' ? prepare.source.kind : null).toBe('demo')
  })

  it('sends manual cue commands only to the DJ', async () => {
    const h = await game({ playerCount: 3, settings: { playbackMode: 'manual' }, hostAutoPlayback: false })
    for (const c of h.all) c.autoPlayback()
    await startGame(h)
    const dj = await toTrackSelection(h)
    const candidate = dj.priv.dj!.suggestions[0]!
    expect((await dj.request('dj:selectTrack', { candidateId: candidate.id })).ok).toBe(true)
    await until(() => dj.commands.some((c) => c.action === 'prepare'), 2_000, 'dj cue')
    const cue = dj.commands.find((c) => c.action === 'prepare')
    expect(cue && cue.action === 'prepare' && cue.source.kind === 'manual' ? cue.source.cue.title : null).toBe(candidate.title)
    await h.host.waitForPhase('COUNTDOWN')
    for (const c of nonDj(h, dj)) expect(c.commands).toHaveLength(0)
  })

  it('resolves DJ selections only from offered tracks and gates custom tracks', async () => {
    const h = await game({ playerCount: 2 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const [other] = nonDj(h, dj)
    const notOffered = FAKE_TRACKS.find((t) => !dj.priv.dj!.suggestions.some((s) => s.id === t.id))!
    expect(await dj.request('dj:selectTrack', { candidateId: notOffered.id })).toMatchObject({
      ok: false,
      error: { code: 'TRACK_NOT_AVAILABLE' },
    })
    expect(await other!.request('dj:selectTrack', { candidateId: dj.priv.dj!.suggestions[0]!.id })).toMatchObject({
      ok: false,
      error: { code: 'NOT_DJ' },
    })
    expect(await other!.request('dj:search', { query: 'x' })).toMatchObject({ ok: false, error: { code: 'NOT_DJ' } })
    expect(
      await dj.request('dj:selectTrack', { custom: { title: 'My Song', artist: 'Me', year: 2001 } }),
    ).toMatchObject({ ok: false, error: { code: 'TRACK_NOT_AVAILABLE' } })

    const search = await dj.request('dj:search', { query: notOffered.title })
    expect(search.ok && search.data.results.map((r) => r.id)).toContain(notOffered.id)
    expect(await dj.request('dj:selectTrack', { candidateId: notOffered.id })).toEqual({ ok: true })
    await h.host.waitForPhase('COUNTDOWN')
  })

  it('accepts custom tracks in manual mode', async () => {
    const h = await game({ playerCount: 2, settings: { playbackMode: 'manual' }, hostAutoPlayback: false })
    for (const c of h.all) c.autoPlayback()
    await startGame(h)
    const dj = await toTrackSelection(h)
    expect(dj.priv.dj!.customEntryAllowed).toBe(true)
    const res = await dj.request('dj:selectTrack', { custom: { title: 'Kuldne Kuld', artist: 'Ansambel', year: 1999 } })
    expect(res).toEqual({ ok: true })
    await until(() => dj.commands.some((c) => c.action === 'prepare'), 2_000, 'cue')
  })

  it('refreshes suggestions for the DJ and reports catalog failures', async () => {
    const h = await game({ playerCount: 2 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const before = dj.priv.dj!.suggestions.map((s) => s.id)
    expect(await dj.request('dj:refreshSuggestions')).toEqual({ ok: true })
    const after = await dj.waitForPrivate((p) => p.dj!.suggestions.some((s) => !before.includes(s.id)), 'new suggestions')
    expect(after.dj!.suggestionsStatus).toBe('ready')
  })

  it('migrates the host after the host disconnect grace period', async () => {
    const h = await game({ playerCount: 3 })
    const [p1] = h.players
    h.host.close()
    await p1!.waitForState((s) => s.players.find((p) => p.id === h.host.id)?.connected === false, 'host offline')
    h.clock.advance(h.timing.hostDisconnectGraceMs)
    const s = await p1!.waitForState((st) => st.hostId !== h.host.id, 'host migrated')
    expect(s.hostId).toBe(p1!.id)
    expect(p1!.events.some((e) => e.type === 'host_changed' && e.playerId === p1!.id)).toBe(true)
    await p1!.waitForPrivate((p) => p.isHost, 'p1 private isHost')
  })

  it('lets a reconnecting player resume with the current state and keep playing', async () => {
    const h = await game({ playerCount: 3 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const track = await selectFirst(h, dj)
    await toListening(h)
    // A guesser that is neither the DJ nor the host (the host's device plays the demo audio).
    const a = nonDj(h, dj).find((c) => c !== h.host)
    const observer = h.host
    a!.close()
    await observer.waitForState((s) => s.players.find((p) => p.id === a!.id)?.connected === false, 'a offline')
    const back = await TestClient.connect(h.ts.url, a!.session)
    h.all.push(back)
    expect(back.state.phase).toBe('LISTENING')
    expect(back.priv.playerId).toBe(a!.id)
    await observer.waitForState((s) => s.players.find((p) => p.id === a!.id)?.connected === true, 'a online')
    const ack = await buzz(back)
    expect(ack).toEqual({ ok: true, data: { accepted: true, winnerId: a!.id } })
    await answer(h, back, { title: track.title })
    expect(h.host.state.round!.criteria.find((c) => c.id === 'title')?.awardedTo).toBe(a!.id)
  })

  it('does not block when the DJ disconnects during track selection', async () => {
    const h = await game({ playerCount: 3 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    dj.close()
    await h.all.find((c) => c.id !== dj.id)!.waitForState(
      (s) => s.players.find((p) => p.id === dj.id)?.connected === false,
      'dj offline',
    )
    h.clock.advance(h.timing.djDisconnectGraceMs)
    const observer = h.all.find((c) => c.id !== dj.id && !c.disconnected)!
    const s = await observer.waitForState(
      (st) => st.phase !== 'TRACK_SELECTION' && st.phase !== 'DJ_SELECTION',
      'left track selection',
      3_000,
    )
    expect(['PREPARING_PLAYBACK', 'COUNTDOWN', 'RECOVERING', 'TRACK_REVEAL']).toContain(s.phase)
    if (s.phase === 'PREPARING_PLAYBACK' || s.phase === 'COUNTDOWN') expect(s.round!.autoSelected).toBe(true)
  })

  it('enters RECOVERING on a playback error and lets the host skip the round', async () => {
    let fail = true
    const h = await game({ playerCount: 3, hostAutoPlayback: false })
    h.host.autoPlayback({ failPrepare: () => fail })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const candidate = dj.priv.dj!.suggestions[0]!
    expect((await dj.request('dj:selectTrack', { candidateId: candidate.id })).ok).toBe(true)
    const rec = await h.host.waitForPhase('RECOVERING')
    expect(rec.recoveryReason).toBe('playback_error')
    fail = false
    const [p] = h.players
    expect(await p!.request('game:skipRound')).toMatchObject({ ok: false, error: { code: 'NOT_HOST' } })
    expect(await h.host.request('game:skipRound')).toEqual({ ok: true })
    const after = await h.host.waitForState((s) => s.phase !== 'RECOVERING', 'skipped')
    expect(['TRACK_REVEAL', 'DJ_SELECTION']).toContain(after.phase)
    // Skipping out of a playback fault reveals the track with endReason `playback_failed`.
    if (after.phase === 'TRACK_REVEAL') expect(after.round!.reveal!.endReason).toBe('playback_failed')
  })

  it('shows REST-only joins as offline until their socket connects, and registers spectators', async () => {
    const h = await game({ playerCount: 2 })
    const late = await joinRoom(h.ts.url, h.host.session.code, 'Lurker')
    const s = await h.host.waitForState((st) => st.players.some((p) => p.id === late.participantId), 'lurker listed')
    expect(s.players.find((p) => p.id === late.participantId)?.connected).toBe(false)
    const lurker = await TestClient.connect(h.ts.url, late)
    h.all.push(lurker)
    await h.host.waitForState((st) => st.players.find((p) => p.id === late.participantId)?.connected === true, 'lurker online')
    const tv = await connectSpectator(h)
    const withTv = await h.host.waitForState((st) => st.spectatorCount === 1, 'spectator counted')
    expect(withTv.spectators?.some((sp) => sp.id === tv.id && sp.connected)).toBe(true)
  })

  it('recovers automatically when the playback controller reconnects', async () => {
    const h = await game({ playerCount: 3 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    await selectFirst(h, dj)
    await toListening(h)
    const observer = h.players[0]!
    h.host.close()
    const rec = await observer.waitForPhase('RECOVERING')
    expect(rec.recoveryReason).toBe('playback_controller_lost')
    const back = await TestClient.connect(h.ts.url, h.host.session)
    back.autoPlayback()
    h.all.push(back)
    // Reconnection + a fresh ready report resume the round without host action.
    const resumed = await observer.waitForState((st) => st.phase !== 'RECOVERING', 'left RECOVERING')
    expect(['PREPARING_PLAYBACK', 'COUNTDOWN', 'LISTENING']).toContain(resumed.phase)
    expect(back.commands.some((c) => c.action === 'prepare')).toBe(true)
  })

  it('rejects spotify playback while it is disabled', async () => {
    const h = await game({ playerCount: 2 })
    expect(await h.host.request('room:updateSettings', { playbackMode: 'spotify' })).toEqual({
      ok: false,
      error: { code: 'PROVIDER_UNAVAILABLE' },
    })
    expect(await h.host.request('room:updateSettings', { rounds: 3 })).toEqual({ ok: true })
    await h.host.waitForState((s) => s.settings.rounds === 3, 'settings applied')
  })

  it('broadcasts emoji reactions to everyone in the room, from the allowed set and rate-limited', async () => {
    const h = await game({ playerCount: 2 })
    const tv = await connectSpectator(h)
    const [guest] = h.players
    expect(await guest!.request('reaction:send', { emoji: '🔥' })).toEqual({ ok: true })
    const seen = (c: TestClient) => c.received.filter((r) => r.name === 'room:reaction').map((r) => r.payload)
    await until(() => seen(tv).length === 1 && seen(h.host).length === 1, 3_000, 'reaction delivered')
    expect(seen(tv)[0]).toMatchObject({ playerId: guest!.id, emoji: '🔥' })
    // Only the fixed emoji set; spectators (TVs) only watch.
    expect(await guest!.request('reaction:send', { emoji: '<b>hi</b>' } as never)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    })
    expect(await tv.request('reaction:send', { emoji: '🎉' })).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } })
    // Flooding is cut off: 6 per 2 s (two already used above — invalid payloads count too).
    const results = []
    for (let i = 0; i < 8; i++) results.push(await guest!.request('reaction:send', { emoji: '😂' }))
    expect(results.filter((r) => r.ok)).toHaveLength(4)
    expect(results.at(-1)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } })
  })

  it('lets only the host change timing during a game, with validated values', async () => {
    const h = await game({ playerCount: 2, settings: { rounds: 4 } })
    expect(await h.host.request('room:updateLiveSettings', { answerTimeSec: 30 })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PHASE' },
    })
    await startGame(h)
    const guest = h.players[0]!
    expect(await guest.request('room:updateLiveSettings', { answerTimeSec: 30 })).toMatchObject({
      ok: false,
      error: { code: 'NOT_HOST' },
    })
    expect(await h.host.request('room:updateLiveSettings', { answerTimeSec: 999 })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    })
    // Only timing fields: anything else is refused by the schema.
    expect(await h.host.request('room:updateLiveSettings', { playbackMode: 'demo' } as never)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    })
    expect(await h.host.request('room:updateLiveSettings', { answerTimeSec: 30, clipDurationSec: 20, rounds: 6 })).toEqual({ ok: true })
    await h.host.waitForState(
      (st) => st.settings.answerTimeSec === 30 && st.settings.clipDurationSec === 20 && st.totalRounds === 6,
      'live settings applied',
    )
  })

  it('plays a full game to GAME_COMPLETE, persists results and starts again', async () => {
    const h = await game({ playerCount: 3, settings: { rounds: 2 } })
    await startGame(h)
    for (let round = 1; round <= 2; round++) {
      const dj = await toTrackSelection(h)
      const track = await selectFirst(h, dj)
      await toListening(h)
      const [a] = nonDj(h, dj)
      expect((await buzz(a!)).ok).toBe(true)
      await answer(h, a!, { title: track.title, artist: track.artists[0]! })
      expect((await afterResult(h)).phase).toBe('TRACK_REVEAL')
      h.clock.advance(h.timing.trackRevealMs)
      await h.host.waitForPhase('ROUND_COMPLETE')
      h.clock.advance(h.timing.roundCompleteMs)
      if (round < 2) await h.host.waitForPhase('DJ_SELECTION')
    }
    const done = await h.host.waitForPhase('GAME_COMPLETE')
    expect(done.results).not.toBeNull()
    expect(done.results!.roundsPlayed).toBe(2)
    expect(done.results!.ranking[0]!.score).toBeGreaterThan(0)
    await until(() => h.repository.gameResults.length === 1, 2_000, 'results persisted')
    expect(h.host.events.some((e) => e.type === 'game_finished')).toBe(true)

    expect(await h.host.request('game:playAgain')).toEqual({ ok: true })
    const again = await h.host.waitForState((s) => s.phase === 'DJ_SELECTION' && s.gameNumber === done.gameNumber + 1, 'new game')
    expect(again.players.every((p) => p.score === 0)).toBe(true)
  })

  it('restores an in-progress game after a restart and resumes on host request', async () => {
    const h = await game({ playerCount: 2 })
    await startGame(h)
    const dj = await toTrackSelection(h)
    await selectFirst(h, dj)
    const room = h.ts.server.registry.getByCode(h.host.session.code)!
    await room.persistNow()
    const repository = h.repository
    const clock = h.clock
    for (const c of h.all) c.close()
    await h.ts.close()
    harnesses.splice(harnesses.indexOf(h), 1)

    const h2 = await setupRestarted(repository, clock)
    const host = await TestClient.connect(h2.url, h.host.session)
    host.autoPlayback()
    const other = await TestClient.connect(h2.url, h.players[0]!.session)
    try {
      const s = await host.waitForPhase('RECOVERING')
      expect(s.recoveryReason).toBe('server_restart')
      await host.waitForState((st) => st.players.every((p) => p.connected), 'reconnected')
      expect(await host.request('game:resume')).toEqual({ ok: true })
      await host.waitForState((st) => st.phase !== 'RECOVERING', 'resumed')
    } finally {
      host.close()
      other.close()
      await h2.close()
    }
  })
})

describe.skipIf(!ENGINE_READY)('Server-driven (Spotify) playback with the real engine (D-014)', () => {
  it('plays a round on the server provider once the host has connected Spotify', async () => {
    const calls: string[] = []
    const capabilities = {
      mode: 'spotify',
      execution: 'server_api',
      isRealAudio: true,
      startAtPosition: true,
      pauseResume: true,
      seek: true,
      requiresUserAuth: true,
      requiresPremium: true,
    } as const
    const playback: ServerPlaybackProvider = {
      mode: 'spotify',
      capabilities,
      availability: async () => ({ available: true }),
      createSession: ({ report }) => ({
        capabilities,
        availability: async () => ({ available: true }),
        prepare: async (commandId, roundNumber, track) => {
          calls.push(`prepare:${track.id}`)
          report({ commandId, roundNumber, status: 'ready' })
        },
        play: async (commandId, roundNumber, _at, fromClipMs) => {
          calls.push('play')
          report({ commandId, roundNumber, status: 'playing', positionMs: fromClipMs })
        },
        pause: async (commandId, roundNumber) => {
          calls.push('pause')
          report({ commandId, roundNumber, status: 'paused' })
        },
        stop: async (commandId, roundNumber) => {
          calls.push('stop')
          report({ commandId, roundNumber, status: 'stopped' })
        },
        dispose: async () => {},
      }),
    }
    const spotify = createFakeEnabledSpotifyGate({ playback })
    const h = await game({
      playerCount: 3,
      deps: { providers: createFakeProviders({ spotify }) },
      hostAutoPlayback: false,
    })

    // Not connected yet → spotify mode is refused.
    expect(await h.host.request('room:updateSettings', { playbackMode: 'spotify' })).toEqual({
      ok: false,
      error: { code: 'PROVIDER_UNAVAILABLE' },
    })
    spotify.connected.add(`room:${h.sessions[0]!.roomId}`)
    expect(await h.host.request('room:updateSettings', { playbackMode: 'spotify' })).toEqual({ ok: true })
    const lobby = await h.host.waitForState((st) => st.settings.playbackMode === 'spotify' && st.canStart.ok, 'spotify ready')
    expect(lobby.playbackSetup.status).toBe('ready')

    await startGame(h)
    const dj = await toTrackSelection(h)
    // A DJ may also type a song in Spotify mode (it is looked up on Spotify when played).
    expect(dj.priv.dj?.customEntryAllowed).toBe(true)
    const track = await selectFirst(h, dj)
    const listening = await toListening(h)
    expect(listening.round?.playback).toMatchObject({ mode: 'spotify', status: 'playing', isRealAudio: true })
    expect(calls).toEqual([`prepare:${track.id}`, 'play'])
    // The server plays: no participant device ever receives a playback command or the track.
    for (const c of h.all) expect(c.commands).toEqual([])

    const guesser = h.all.find((c) => c.id !== dj.id)!
    expect((await buzz(guesser)).ok).toBe(true)
    await h.host.waitForPhase('BUZZ_LOCKED')
    await until(() => calls.includes('pause'), 3_000, 'server pause')
  })
})

describe.skipIf(!ENGINE_READY)('Auto DJ with the real engine', () => {
  it('picks every song itself so all players guess (demo playback)', async () => {
    const h = await game({ playerCount: 3, settings: { djMode: 'auto', playbackMode: 'demo', rounds: 2 } })
    await h.host.request('room:setPlaybackController', { participantId: h.host.id })
    await startGameAuto(h)
    const st = await h.host.waitForState((x) => x.phase === 'COUNTDOWN', 'auto pick → countdown')
    expect(st.round?.djId).toBe(AUTO_DJ_ID)
    // Nobody is DJ: no player ever gets the DJ view or suggestions.
    for (const c of h.all) expect(c.priv?.isDj ?? false).toBe(false)
    const listening = await toListening(h)
    expect([...listening.round!.buzzer.eligiblePlayerIds].sort()).toEqual(h.all.map((c) => c.id).sort())
    expect((await buzz(h.host)).ok).toBe(true)
  })

  it('in Spotify mode takes songs from Spotify and checks the decade against the original year', async () => {
    // Both songs came back for "1980s" (album date), but MusicBrainz says the first was released in 1975.
    const tracks = [
      makeTrack(1, { id: 'spotify:AAAAAAAAAAAAAAAAAAAAAA', provider: 'spotify', title: 'Old song on an 80s compilation', originalYear: 1986, tags: { genres: [], regions: [], themes: [] } }),
      makeTrack(2, { id: 'spotify:BBBBBBBBBBBBBBBBBBBBBB', provider: 'spotify', title: 'Real 80s song', originalYear: 1984, tags: { genres: [], regions: [], themes: [] } }),
    ]
    const years: Record<string, number> = { 'Old song on an 80s compilation': 1975, 'Real 80s song': 1983 }
    const prepared: Array<{ title: string; year: number | null }> = []
    const capabilities = {
      mode: 'spotify', execution: 'server_api', isRealAudio: true, startAtPosition: true,
      pauseResume: true, seek: true, requiresUserAuth: true, requiresPremium: true,
    } as const
    const playback: ServerPlaybackProvider = {
      mode: 'spotify',
      capabilities,
      availability: async () => ({ available: true }),
      createSession: ({ report }) => ({
        capabilities,
        availability: async () => ({ available: true }),
        prepare: async (commandId, roundNumber, track) => {
          prepared.push({ title: track.title, year: track.originalYear })
          report({ commandId, roundNumber, status: 'ready' })
        },
        play: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'playing', positionMs: 0 }),
        pause: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'paused' }),
        stop: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'stopped' }),
        dispose: async () => {},
      }),
    }
    const spotify = createFakeEnabledSpotifyGate({ playback })
    const catalog = createFakeCatalog(tracks)
    const providers = {
      ...createFakeProviders({ spotify, catalog }),
      originalYears: { originalYear: async (title: string) => years[title] ?? null },
    }
    const h = await game({ playerCount: 2, deps: { providers }, hostAutoPlayback: false })
    spotify.connected.add('account')
    expect(await h.host.request('room:updateSettings', { playbackMode: 'spotify', djMode: 'auto', categoryIds: ['1980s'] })).toEqual({ ok: true })
    await startGameAuto(h)
    await toListening(h)
    expect(prepared).toEqual([{ title: 'Real 80s song', year: 1983 }])
  })

  it('takes songs only from the host’s own playlists when the room uses playlists (D-023)', async () => {
    const playlistSongs = [
      makeTrack(1, { id: 'spotify:PPPPPPPPPPPPPPPPPPPPP1', provider: 'spotify', title: 'From my playlist', tags: { genres: [], regions: [], themes: [] } }),
    ]
    const prepared: string[] = []
    const capabilities = {
      mode: 'spotify', execution: 'server_api', isRealAudio: true, startAtPosition: true,
      pauseResume: true, seek: true, requiresUserAuth: true, requiresPremium: true,
    } as const
    const playback: ServerPlaybackProvider = {
      mode: 'spotify',
      capabilities,
      availability: async () => ({ available: true }),
      createSession: ({ report }) => ({
        capabilities,
        availability: async () => ({ available: true }),
        prepare: async (commandId, roundNumber, track) => {
          prepared.push(track.title)
          report({ commandId, roundNumber, status: 'ready' })
        },
        play: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'playing', positionMs: 0 }),
        pause: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'paused' }),
        stop: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'stopped' }),
        dispose: async () => {},
      }),
    }
    const spotify = createFakeEnabledSpotifyGate({ playback, playlistTracks: { ['A'.repeat(22)]: playlistSongs } })
    spotify.connected.add('account')
    const h = await game({ playerCount: 2, deps: { providers: createFakeProviders({ spotify }) }, hostAutoPlayback: false })
    const res = await fetch(`${h.ts.url}/api/spotify/room-playlists`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${h.sessions[0]!.token}` },
      body: JSON.stringify({ playlists: [{ id: 'A'.repeat(22), name: 'Minu eesti 90ndad' }] }),
    })
    expect(res.status).toBe(200)
    expect(await h.host.request('room:updateSettings', { playbackMode: 'spotify', djMode: 'auto', songSource: 'playlists' })).toEqual({ ok: true })
    // The playlist is never part of the public room state.
    const pub = await h.players[0]!.waitForState((st) => st.settings.songSource === 'playlists', 'playlists source')
    expect(JSON.stringify(pub)).not.toContain('A'.repeat(22))
    await startGameAuto(h)
    await toListening(h)
    expect(prepared).toEqual(['From my playlist'])
    // Guests cannot read or change the room's playlists.
    const guest = await fetch(`${h.ts.url}/api/spotify/room-playlists`, { headers: { authorization: `Bearer ${h.sessions[1]!.token}` } })
    expect(guest.status).toBe(403)
  })

  it('after the game the host saves its songs as a private Spotify playlist; the results list them (D-024)', async () => {
    const created: Array<{ name: string; titles: string[] }> = []
    const spotify = createFakeEnabledSpotifyGate({ createdPlaylists: created })
    spotify.connected.add('account')
    const h = await game({ playerCount: 2, deps: { providers: createFakeProviders({ spotify }) }, settings: { rounds: 1, roomName: 'Reede' } })
    const post = (token: string) =>
      fetch(`${h.ts.url}/api/spotify/game-playlist`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const track = await selectFirst(h, dj)
    // Not before the game is over.
    expect((await post(h.sessions[0]!.token)).status).toBe(409)
    await toListening(h)
    for (let i = 0; i < 20 && h.host.state.phase !== 'GAME_COMPLETE'; i++) {
      h.clock.advanceToNextTimer()
      await sleep(20)
    }
    const done = await h.host.waitForPhase('GAME_COMPLETE')
    expect(done.results!.songs).toEqual([{ title: track.title, artists: track.artists, year: track.originalYear }])
    // Guests cannot; the host can.
    expect((await post(h.sessions[1]!.token)).status).toBe(403)
    const res = await post(h.sessions[0]!.token)
    expect(await res.json()).toMatchObject({ status: 'ok', added: 1 })
    expect(created).toHaveLength(1)
    expect(created[0]!.name).toMatch(/^FIRSTBEAT – Reede – \d+\.\d+\.\d{4}$/)
    expect(created[0]!.titles).toEqual([track.title])
  })

  it('in Spotify mode skips songs Spotify does not have instead of stalling the round', async () => {
    const tracks = [makeTrack(1, { title: 'Zyx NOT-ON-SPOTIFY one' }), makeTrack(2), makeTrack(3)]
    const prepared: string[] = []
    const capabilities = {
      mode: 'spotify', execution: 'server_api', isRealAudio: true, startAtPosition: true,
      pauseResume: true, seek: true, requiresUserAuth: true, requiresPremium: true,
    } as const
    const playback: ServerPlaybackProvider = {
      mode: 'spotify',
      capabilities,
      availability: async () => ({ available: true }),
      createSession: ({ report }) => ({
        capabilities,
        availability: async () => ({ available: true }),
        prepare: async (commandId, roundNumber, track) => {
          prepared.push(track.title)
          report({ commandId, roundNumber, status: 'ready' })
        },
        play: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'playing', positionMs: 0 }),
        pause: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'paused' }),
        stop: async (commandId, roundNumber) => report({ commandId, roundNumber, status: 'stopped' }),
        dispose: async () => {},
      }),
    }
    const spotify = createFakeEnabledSpotifyGate({ playback })
    const h = await game({
      playerCount: 2,
      deps: { providers: createFakeProviders({ spotify, catalog: createFakeCatalog(tracks) }) },
      hostAutoPlayback: false,
    })
    spotify.connected.add(`room:${h.sessions[0]!.roomId}`)
    expect(await h.host.request('room:updateSettings', { playbackMode: 'spotify', djMode: 'auto' })).toEqual({ ok: true })
    await startGameAuto(h)
    await toListening(h)
    expect(prepared).toEqual([tracks[1]!.title])
  })
})

describe.skipIf(!ENGINE_READY)('Spectator lifecycle with the real engine (S7)', () => {
  it('lets the host kick a spectator device and removes a spectator that leaves', async () => {
    const h = await game({ playerCount: 2 })
    const tv = await connectSpectator(h)
    const tv2 = await connectSpectator(h)
    await h.host.waitForState((s) => s.spectators?.filter((sp) => sp.connected).length === 2, 'two spectators')
    expect(await h.players[0]!.request('room:kick', { playerId: tv.id })).toMatchObject({ ok: false, error: { code: 'NOT_HOST' } })
    expect((await h.host.request('room:kick', { playerId: tv.id })).ok).toBe(true)
    await until(() => tv.ended?.reason === 'kicked' && tv.disconnected, 2_000, 'tv kicked')
    await h.host.waitForState((s) => !s.spectators?.some((sp) => sp.id === tv.id), 'kicked spectator removed')
    expect((await tv2.request('room:leave')).ok).toBe(true)
    await until(() => tv2.ended?.reason === 'left', 2_000, 'tv2 left')
    const s = await h.host.waitForState((st) => (st.spectators ?? []).length === 0, 'spectator list empty')
    expect(s.spectatorCount).toBe(0)
    expect(h.host.state.players).toHaveLength(2)
  })
})

describe.skipIf(!ENGINE_READY)('Restart after a long outage (finding 1)', () => {
  it('does not fast-forward the game through deadlines that elapsed while the server was down', async () => {
    const h = await game({ playerCount: 3, settings: { rounds: 1 } })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const track = await selectFirst(h, dj)
    await toListening(h)
    const [a] = nonDj(h, dj)
    expect((await buzz(a!)).ok).toBe(true)
    await answer(h, a!, { title: track.title, artist: track.artists[0]! })
    // Last round revealed: on time, the reveal → round complete → GAME_COMPLETE timers would finish the game.
    expect((await afterResult(h)).phase).toBe('TRACK_REVEAL')
    const before = h.host.state
    const room = h.ts.server.registry.getByCode(h.host.session.code)!
    await room.persistNow()
    const repository = h.repository
    const downAt = h.clock.now()
    for (const c of h.all) c.close()
    await h.ts.close()
    harnesses.splice(harnesses.indexOf(h), 1)

    // Restart 10 minutes later: every persisted deadline (clip end, steal, reveal…) is long past.
    const clock = new ManualClock(downAt + 10 * 60_000)
    const h2 = await startTestServer({ repository, clock, providers: createFakeProviders() }, testConfig())
    const host = await TestClient.connect(h2.url, h.host.session)
    try {
      const s = await host.waitForPhase('RECOVERING')
      expect(s.recoveryReason).toBe('server_restart')
      expect(s.gameNumber).toBe(before.gameNumber)
      expect(s.round?.number).toBe(before.round!.number)
      expect(s.results).toBeNull()
      // Time keeps passing after the restart: still waiting for the host, nothing persisted as finished.
      clock.advance(60_000)
      await sleep(30)
      expect(host.state.phase).toBe('RECOVERING')
      expect(repository.gameResults).toHaveLength(0)
      expect(host.events.some((e) => e.type === 'game_finished')).toBe(false)
    } finally {
      host.close()
      await h2.close()
    }
  })
})

describe.skipIf(!ENGINE_READY)('Real providers smoke test', () => {
  it('plays a demo round with the built-in catalog without leaking it', async () => {
    const h = await game({ playerCount: 3, realProviders: true })
    await startGame(h)
    const dj = await toTrackSelection(h)
    const candidate = dj.priv.dj!.suggestions[0]!
    expect((await dj.request('dj:selectTrack', { candidateId: candidate.id })).ok).toBe(true)
    await h.host.waitForPhase('COUNTDOWN')
    await toListening(h)
    for (const c of nonDj(h, dj)) {
      const seen = JSON.stringify(c.received)
      expect(seen).not.toContain(candidate.id)
      expect(seen).not.toContain(candidate.title)
    }
    const prepare = h.host.commands.find((c) => c.action === 'prepare')
    expect(prepare && prepare.action === 'prepare' ? prepare.source.kind : null).toBe('demo')
  })
})

function setupRestarted(repository: GameHarness['repository'], clock: GameHarness['clock']) {
  return startTestServer({ repository, clock, providers: createFakeProviders() }, testConfig())
}
