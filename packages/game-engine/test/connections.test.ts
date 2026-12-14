import { describe, expect, it } from 'vitest'
import { Harness, TIMINGS, makeTrack } from './harness'

function startWithDj(h: Harness, wanted: (dj: string) => boolean): void {
  // Seeds are deterministic; retry the game start until the DJ fits the scenario.
  for (let i = 0; i < 50; i++) {
    h.start()
    if (wanted(h.dj())) return
    h.ok({ type: 'END_GAME', by: h.pub().hostId })
    h.ok({ type: 'RETURN_TO_LOBBY', by: h.pub().hostId })
  }
  throw new Error('no suitable DJ')
}

describe('host handling', () => {
  it('migrates the host after the grace period to the lowest-seat connected player', () => {
    const h = new Harness()
    h.setConnected('host', false)
    expect(h.engine.nextDeadline()).toBe(h.now + TIMINGS.hostDisconnectGraceMs)
    h.advance(TIMINGS.hostDisconnectGraceMs - 1)
    expect(h.pub().hostId).toBe('host')
    h.advance(1)
    expect(h.pub().hostId).toBe('p1')
    expect(h.events('host_changed').at(-1)).toEqual({ type: 'host_changed', playerId: 'p1' })
    // A returning ex-host does not regain the role.
    h.setConnected('host', true)
    expect(h.pub().hostId).toBe('p1')
    expect(h.engine.isHost('p1')).toBe(true)
  })

  it('a host who reconnects within the grace period keeps the role', () => {
    const h = new Harness()
    h.setConnected('host', false)
    h.advance(10_000)
    h.setConnected('host', true)
    expect(h.engine.nextDeadline()).toBeNull()
    h.advance(TIMINGS.hostDisconnectGraceMs)
    expect(h.pub().hostId).toBe('host')
  })

  it('TRANSFER_HOST and a leaving host move the role immediately', () => {
    const h = new Harness()
    expect(h.err({ type: 'TRANSFER_HOST', by: 'p1', playerId: 'p2' })).toBe('NOT_HOST')
    h.setConnected('p2', false)
    expect(h.err({ type: 'TRANSFER_HOST', by: 'host', playerId: 'p2' })).toBe('NOT_ELIGIBLE')
    h.ok({ type: 'TRANSFER_HOST', by: 'host', playerId: 'p3' })
    expect(h.pub().hostId).toBe('p3')
    h.ok({ type: 'PLAYER_LEAVE', playerId: 'p3' })
    expect(h.pub().hostId).toBe('host')
    expect(h.effectsOf('PARTICIPANT_REMOVED').at(-1)).toEqual({
      type: 'PARTICIPANT_REMOVED',
      playerId: 'p3',
      reason: 'left',
      participantKind: 'player',
    })
  })

  it('demo controller follows the host by default', () => {
    const h = new Harness()
    expect(h.priv('host').isPlaybackController).toBe(true)
    h.ok({ type: 'TRANSFER_HOST', by: 'host', playerId: 'p1' })
    expect(h.priv('p1').isPlaybackController).toBe(true)
    h.ok({ type: 'SET_PLAYBACK_CONTROLLER', by: 'p1', participantId: 'p2' })
    h.ok({ type: 'KICK', by: 'p1', playerId: 'p2' })
    expect(h.effectsOf('PARTICIPANT_REMOVED').at(-1)).toMatchObject({ reason: 'kicked' })
    expect(h.events('player_left').at(-1)).toEqual({ type: 'player_left', playerId: 'p2', reason: 'kicked' })
    expect(h.priv('p1').isPlaybackController).toBe(true)
  })
})

describe('start blockers', () => {
  it('needs enough connected players and a connected demo controller', () => {
    const h = new Harness({ players: 2 })
    h.setConnected('p1', false)
    expect(h.pub().canStart).toEqual({ ok: false, blockers: ['NOT_ENOUGH_PLAYERS'] })
    expect(h.err({ type: 'START_GAME', by: 'host' })).toBe('NOT_ENOUGH_PLAYERS')
    h.setConnected('p1', true)
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: true })
    h.ok({ type: 'SET_PLAYBACK_CONTROLLER', by: 'host', participantId: 'tv' })
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: false })
    expect(h.pub().canStart.blockers).toEqual(['PLAYBACK_CONTROLLER_MISSING'])
    expect(h.pub().spectatorCount).toBe(0)
    expect(h.err({ type: 'START_GAME', by: 'host' })).toBe('PROVIDER_UNAVAILABLE')
  })

  it('spotify mode depends on PROVIDER_STATUS', () => {
    const h = new Harness({ settings: { playbackMode: 'spotify' } })
    h.ok({ type: 'PROVIDER_STATUS', status: 'unavailable' })
    expect(h.pub().canStart.blockers).toEqual(['PROVIDER_UNAVAILABLE'])
    expect(h.pub().playbackSetup).toMatchObject({ mode: 'spotify', status: 'unavailable', controller: { kind: 'server' } })
    h.ok({ type: 'PROVIDER_STATUS', status: 'ready' })
    expect(h.pub().canStart.ok).toBe(true)
  })

  it('settings can be changed in the lobby only, and invalid patches are rejected', () => {
    const h = new Harness()
    h.ok({ type: 'UPDATE_SETTINGS', by: 'host', patch: { rounds: 7, criteria: { year: { enabled: false } } } })
    expect(h.pub().totalRounds).toBe(7)
    expect(h.err({ type: 'UPDATE_SETTINGS', by: 'host', patch: { categoryIds: ['free', '1990s'] } })).toBe('INVALID_SETTINGS')
    expect(h.err({ type: 'UPDATE_SETTINGS', by: 'p1', patch: { rounds: 2 } })).toBe('NOT_HOST')
  })
})

describe('disconnected players never block the game', () => {
  it('offline DJ in TRACK_SELECTION → auto-pick after djDisconnectGraceMs (demo mode)', () => {
    const h = new Harness()
    startWithDj(h, (dj) => dj !== 'host')
    h.toTrackSelection()
    h.setConnected(h.dj(), false)
    expect(h.engine.nextDeadline()).toBe(h.now + TIMINGS.djDisconnectGraceMs)
    h.advance(TIMINGS.djDisconnectGraceMs)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.round().autoSelected).toBe(true)
  })

  it('manual mode: offline DJ is replaced round-robin and TRACK_SELECTION restarts', () => {
    const h = new Harness({ settings: { playbackMode: 'manual' } })
    h.start()
    h.toTrackSelection()
    const oldDj = h.dj()
    h.setConnected(oldDj, false)
    h.advance(TIMINGS.djDisconnectGraceMs)
    expect(h.phase()).toBe('TRACK_SELECTION')
    expect(h.dj()).not.toBe(oldDj)
    expect(h.round().number).toBe(1)
    expect(h.pub().deadline).toBe(h.now + h.settings.trackSelectionTimeSec * 1000)
    expect(h.events('dj_assigned').at(-1)).toMatchObject({ playerId: h.dj(), roundNumber: 1 })
    expect(h.effectsOf('REQUEST_SUGGESTIONS').at(-1)).toMatchObject({ djId: h.dj() })
  })

  it('manual mode: DJ lost while the clip is needed → RECOVERING(dj_lost); reconnect resumes, grace replaces', () => {
    const h = new Harness({ settings: { playbackMode: 'manual' } })
    h.start()
    const track = h.toListening()
    const dj = h.dj()
    h.setConnected(dj, false)
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'dj_lost', suspendedPhase: 'LISTENING' })
    h.advance(2_000)
    h.setConnected(dj, true)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    h.playClip()
    expect(h.round().buzzer.open).toBe(true)

    h.setConnected(dj, false)
    expect(h.phase()).toBe('RECOVERING')
    h.advance(TIMINGS.djDisconnectGraceMs)
    expect(h.phase()).toBe('TRACK_SELECTION')
    expect(h.dj()).not.toBe(dj)
    expect(h.engine.playedTrackIds()).toContain(track.id) // interrupted track is excluded
  })

  it('demo controller lost mid-clip → RECOVERING(playback_controller_lost); reconnection resumes', () => {
    const h = new Harness()
    startWithDj(h, (dj) => dj !== 'host')
    h.toListening()
    h.advance(3_000)
    h.setConnected('host', false)
    expect(h.pub()).toMatchObject({ phase: 'RECOVERING', recoveryReason: 'playback_controller_lost' })
    expect(h.lastPlayback().request.action).toBe('pause')
    h.advance(5_000)
    h.setConnected('host', true)
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    h.report('ready')
    expect(h.lastPlayback('resume').request).toMatchObject({ fromClipMs: 3_000 })
  })

  it('host may switch the demo controller while recovering', () => {
    const h = new Harness()
    startWithDj(h, (dj) => dj !== 'host')
    h.toListening()
    h.setConnected('host', false)
    expect(h.phase()).toBe('RECOVERING')
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 'tv', connected: true })
    h.ok({ type: 'SET_PLAYBACK_CONTROLLER', by: 'host', participantId: 'tv' })
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.lastPlayback('prepare').target).toEqual({ kind: 'participant', id: 'tv' })
  })

  it('host migration lets a host-following demo controller resume automatically', () => {
    const h = new Harness()
    startWithDj(h, (dj) => dj !== 'host')
    h.toListening()
    h.setConnected('host', false)
    expect(h.phase()).toBe('RECOVERING')
    h.advance(TIMINGS.hostDisconnectGraceMs)
    expect(h.pub().hostId).not.toBe('host')
    expect(h.phase()).toBe('PREPARING_PLAYBACK')
    expect(h.lastPlayback('prepare').target).toEqual({ kind: 'participant', id: h.pub().hostId })
  })

  it('answering player leaves → attempt submitted empty, round continues', () => {
    const h = new Harness({ players: 4 })
    h.start()
    h.toListening()
    const [a] = h.nonDj().filter((id) => id !== 'host')
    h.buzzAndAnswerPhase(a!)
    h.ok({ type: 'PLAYER_LEAVE', playerId: a! })
    expect(h.phase()).toBe('ANSWER_VALIDATION')
    expect(h.round().attempts[0]).toMatchObject({ playerId: a, points: 0 })
    h.advance(TIMINGS.answerResultMs)
    expect(h.phase()).toBe('STEAL')
    expect(h.round().buzzer.eligiblePlayerIds).not.toContain(a)
  })

  it('answering player who disconnects simply runs out of time', () => {
    const h = new Harness()
    h.start()
    h.toListening()
    const [a] = h.nonDj().filter((id) => id !== 'host')
    h.buzzAndAnswerPhase(a!)
    h.setConnected(a!, false)
    expect(h.phase()).toBe('ANSWERING')
    h.next()
    expect(h.phase()).toBe('ANSWER_VALIDATION')
  })

  it('DJ leaving mid-round skips the round; before a track is picked another DJ takes over', () => {
    const h = new Harness({ players: 4, settings: { rounds: 3 } })
    startWithDj(h, (dj) => dj !== 'host')
    const track = h.toListening()
    h.ok({ type: 'PLAYER_LEAVE', playerId: h.dj() })
    expect(h.phase()).toBe('TRACK_REVEAL')
    expect(h.round().reveal).toMatchObject({ endReason: 'skipped' })
    expect(h.round().reveal!.track.title).toBe(track.title)
    h.finishRound()
    expect(h.round().number).toBe(2)

    h.toTrackSelection()
    const dj2 = h.dj()
    if (dj2 === h.pub().hostId) return
    h.ok({ type: 'KICK', by: h.pub().hostId, playerId: dj2 })
    expect(h.phase()).toBe('TRACK_SELECTION')
    expect(h.round().number).toBe(2)
    expect(h.dj()).not.toBe(dj2)
  })

  it('mid-game joins start at 0 and are part of later windows; everybody leaving aborts the room', () => {
    const h = new Harness({ players: 2 })
    h.start()
    h.toListening()
    h.join('newbie')
    expect(h.pub().players.find((p) => p.id === 'newbie')).toMatchObject({ score: 0, seat: 2, connected: true })
    expect(h.round().buzzer.eligiblePlayerIds).not.toContain('newbie')
    h.next()
    h.finishRound()
    h.toListening()
    if (h.dj() !== 'newbie') expect(h.round().buzzer.eligiblePlayerIds).toContain('newbie')
    for (const id of ['newbie', 'p1', 'host']) h.ok({ type: 'PLAYER_LEAVE', playerId: id })
    expect(h.phase()).toBe('ABORTED')
    expect(h.effectsOf('ROOM_EMPTY')).toHaveLength(1)
  })

  it('spectators: count only connected ones and never appear as players', () => {
    const h = new Harness()
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 's1', connected: true })
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 's2', connected: true })
    h.ok({ type: 'SPECTATOR_CONNECTION', spectatorId: 's2', connected: false })
    expect(h.pub().spectatorCount).toBe(1)
    expect(h.pub().spectators).toEqual([
      { id: 's1', connected: true },
      { id: 's2', connected: false },
    ])
    expect(h.pub().players.map((p) => p.id)).not.toContain('s1')
    expect(h.engine.getSpectatorState('s1')).toEqual({ spectatorId: 's1', isPlaybackController: false })
    expect(h.err({ type: 'SPECTATOR_CONNECTION', spectatorId: 'p1', connected: true })).toBe('INVALID_PAYLOAD')
  })

  it('profile updates and the room capacity', () => {
    const h = new Harness({ players: 16 })
    expect(h.err({ type: 'PLAYER_JOIN', player: { id: 'x', name: 'X', avatar: { emoji: 'x', hue: 1 } } })).toBe('ROOM_FULL')
    h.ok({ type: 'PLAYER_UPDATE_PROFILE', playerId: 'p1', name: 'Renamed', avatar: { emoji: '🐱', hue: 200 } })
    expect(h.pub().players.find((p) => p.id === 'p1')).toMatchObject({ name: 'Renamed', avatar: { emoji: '🐱', hue: 200 } })
    expect(makeTrack(1).id).not.toBe(makeTrack(2).id)
  })
})
