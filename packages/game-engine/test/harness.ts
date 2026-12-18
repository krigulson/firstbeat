/**
 * Test driver: a room engine with seeded rng, deterministic ids and an explicit clock, plus
 * helpers that play through rounds the way the server would (answering REQUEST_SUGGESTIONS,
 * relaying PLAYBACK reports from the controller, advancing time with tick()).
 */
import { expect } from 'vitest'
import type { AnswerKey } from '@firstbeat/answer-engine'
import {
  DEFAULT_ROOM_SETTINGS,
  TIMING,
  applySettingsPatch,
  createSeededRng,
  type AnswerInput,
  type PrivatePlayerState,
  type PublicRoomState,
  type Rng,
  type RoomSettings,
  type RoomSettingsPatch,
  type TimingConfig,
  type Track,
} from '@firstbeat/shared'
import {
  createRoomEngine,
  restoreRoomEngine,
  type EngineCommand,
  type EngineEffect,
  type EngineResult,
  type PlaybackRequest,
  type RoomEngine,
} from '../src'

export const T0 = 1_700_000_000_000
export const TIMINGS: TimingConfig = { ...TIMING }

const TITLES = [
  'Bohemian Rhapsody',
  'Smells Like Teen Spirit',
  'Billie Jean',
  'Like a Prayer',
  'Hotel California',
  'Purple Rain',
  'Wonderwall',
  'Rolling in the Deep',
  'Take On Me',
  'Africa',
  'Dancing Queen',
  'Sweet Child O Mine',
  'Superstition',
  'Respect',
  'Imagine',
  'Hey Jude',
  'Vogue',
  'Toxic',
  'Halo',
  'Valerie',
  'Sledgehammer',
  'Kids',
  'Creep',
  'Roxanne',
]
const ARTISTS = [
  'Queen',
  'Nirvana',
  'Michael Jackson',
  'Madonna',
  'Eagles',
  'Prince',
  'Oasis',
  'Adele',
  'a-ha',
  'Toto',
  'ABBA',
  'Guns N Roses',
  'Stevie Wonder',
  'Aretha Franklin',
  'John Lennon',
  'The Beatles',
  'Madonna',
  'Britney Spears',
  'Beyonce',
  'Amy Winehouse',
  'Peter Gabriel',
  'MGMT',
  'Radiohead',
  'The Police',
]

export function makeTrack(n: number, overrides: Partial<Track> = {}): Track {
  const i = n % TITLES.length
  return {
    id: `builtin:trk-${1000 + n}`,
    provider: 'builtin',
    providerTrackId: `trk-${1000 + n}`,
    title: TITLES[i]!,
    titleAliases: [],
    artists: [ARTISTS[i]!],
    artistAliases: [],
    originalYear: 1970 + (n % 50),
    yearSource: 'curated',
    yearReliability: 'reliable',
    durationMs: 240_000,
    artworkUrl: `https://art.example/cover-${1000 + n}.jpg`,
    tags: { genres: ['pop'], regions: [], themes: [] },
    version: 'original',
    attribution: null,
    ...overrides,
  }
}

export interface HarnessOptions {
  players?: number
  settings?: RoomSettingsPatch
  seed?: number
  timing?: Partial<TimingConfig>
}

export type PlaybackEffect = Extract<EngineEffect, { type: 'PLAYBACK' }>

export class Harness {
  engine: RoomEngine
  now = T0
  readonly log: EngineEffect[] = []
  /** Called after every command / tick (e.g. invariant checks). */
  observers: Array<(h: Harness) => void> = []
  private idCounter = 0
  private trackCounter = 0
  readonly playerIds: string[]
  readonly rng: Rng

  constructor(options: HarnessOptions = {}) {
    const settings = applySettingsPatch(
      { ...DEFAULT_ROOM_SETTINGS, playbackMode: 'demo', rounds: 3 },
      options.settings ?? {},
    )
    if (!settings) throw new Error('invalid test settings')
    this.rng = createSeededRng(options.seed ?? 42)
    this.engine = createRoomEngine({
      roomId: 'room-1',
      code: 'ABCDE',
      hostPlayer: { id: 'host', name: 'Hosty', avatar: { emoji: '🎧', hue: 10 } },
      settings,
      rng: this.rng,
      newId: () => `id-${++this.idCounter}`,
      now: this.now,
      timing: options.timing,
    })
    this.playerIds = ['host']
    const count = options.players ?? 4
    for (let i = 1; i < count; i++) this.join(`p${i}`)
  }

  newId(): string {
    return `id-${++this.idCounter}`
  }

  restore(): void {
    const snap = JSON.parse(JSON.stringify(this.engine.snapshot())) as ReturnType<RoomEngine['snapshot']>
    this.engine = restoreRoomEngine(snap, { rng: this.rng, newId: () => this.newId(), now: this.now })
  }

  get settings(): RoomSettings {
    return this.pub().settings
  }

  // ───────────── raw access ─────────────

  cmd(command: EngineCommand): EngineResult {
    const result = this.engine.handle(command, this.now)
    if (result.ok) this.log.push(...result.effects)
    for (const o of this.observers) o(this)
    return result
  }

  ok(command: EngineCommand): EngineEffect[] {
    const result = this.cmd(command)
    if (!result.ok) throw new Error(`${command.type} rejected: ${result.error.code} ${result.error.message ?? ''}`)
    return result.effects
  }

  err(command: EngineCommand): string {
    const result = this.cmd(command)
    if (result.ok) throw new Error(`${command.type} unexpectedly accepted`)
    return result.error.code
  }

  tick(): EngineEffect[] {
    const effects = this.engine.tick(this.now)
    this.log.push(...effects)
    for (const o of this.observers) o(this)
    return effects
  }

  advance(ms: number): EngineEffect[] {
    this.now += ms
    return this.tick()
  }

  /** Jumps to the next deadline and ticks. */
  next(): EngineEffect[] {
    const d = this.engine.nextDeadline()
    if (d == null) throw new Error('no pending deadline')
    this.now = Math.max(this.now, d)
    return this.tick()
  }

  pub(): PublicRoomState {
    return this.engine.getPublicState(this.now)
  }

  priv(playerId: string): PrivatePlayerState {
    return this.engine.getPrivateState(playerId, this.now)
  }

  phase(): string {
    return this.pub().phase
  }

  // ───────────── effects ─────────────

  lastPlayback(action?: PlaybackRequest['action']): PlaybackEffect {
    for (let i = this.log.length - 1; i >= 0; i--) {
      const e = this.log[i]!
      if (e.type === 'PLAYBACK' && (!action || e.request.action === action)) return e
    }
    throw new Error(`no PLAYBACK ${action ?? ''} effect`)
  }

  events(type?: string): Array<Extract<EngineEffect, { type: 'EVENT' }>['event']> {
    return this.log.flatMap((e) => (e.type === 'EVENT' && (!type || e.event.type === type) ? [e.event] : []))
  }

  effectsOf<K extends EngineEffect['type']>(type: K): Array<Extract<EngineEffect, { type: K }>> {
    return this.log.filter((e): e is Extract<EngineEffect, { type: K }> => e.type === type)
  }

  // ───────────── membership ─────────────

  join(id: string): void {
    this.ok({ type: 'PLAYER_JOIN', player: { id, name: `Name ${id}`, avatar: { emoji: '🙂', hue: 100 } } })
    this.playerIds.push(id)
  }

  setConnected(playerId: string, connected: boolean): EngineEffect[] {
    return this.ok({ type: 'PLAYER_CONNECTION', playerId, connected })
  }

  // ───────────── round driving ─────────────

  dj(): string {
    const dj = this.engine.currentDjId()
    if (!dj) throw new Error('no DJ')
    return dj
  }

  round(): NonNullable<PublicRoomState['round']> {
    const round = this.pub().round
    if (!round) throw new Error('no round')
    return round
  }

  nonDj(): string[] {
    const dj = this.dj()
    return this.pub()
      .players.filter((p) => p.id !== dj)
      .map((p) => p.id)
  }

  start(): void {
    this.ok({ type: 'START_GAME', by: this.pub().hostId })
    expect(this.phase()).toBe('DJ_SELECTION')
  }

  freshTracks(count: number): Track[] {
    return Array.from({ length: count }, () => makeTrack(this.trackCounter++))
  }

  /** Answers the latest REQUEST_SUGGESTIONS. */
  suggest(tracks: Track[] = this.freshTracks(3)): Track[] {
    const req = this.effectsOf('REQUEST_SUGGESTIONS').at(-1)
    if (!req) throw new Error('no REQUEST_SUGGESTIONS')
    this.ok({ type: 'SET_SUGGESTIONS', roundNumber: req.roundNumber, requestId: req.requestId, tracks, status: 'ready' })
    return tracks
  }

  /** From DJ_SELECTION: suggestions → TRACK_SELECTION. */
  toTrackSelection(tracks?: Track[]): Track[] {
    const t = this.suggest(tracks)
    if (this.phase() === 'DJ_SELECTION') this.advance(TIMINGS.djAnnounceMs)
    expect(this.phase()).toBe('TRACK_SELECTION')
    return t
  }

  select(track: Track): void {
    this.ok({ type: 'SELECT_TRACK', by: this.dj(), roundNumber: this.round().number, track })
  }

  controllerId(effect: PlaybackEffect): string {
    return effect.target.kind === 'server' ? 'server' : effect.target.id
  }

  report(status: 'ready' | 'playing' | 'paused' | 'stopped' | 'error', action?: PlaybackRequest['action']): EngineResult {
    const effect = this.lastPlayback(action ?? (status === 'ready' ? 'prepare' : undefined))
    return this.cmd({
      type: 'PLAYBACK_REPORT',
      from: this.controllerId(effect),
      commandId: effect.request.commandId,
      roundNumber: effect.request.roundNumber,
      status,
    })
  }

  /** PREPARING_PLAYBACK → COUNTDOWN → LISTENING (controller reports ready and playing). */
  playClip(): void {
    expect(this.phase()).toBe('PREPARING_PLAYBACK')
    expect(this.report('ready').ok).toBe(true)
    expect(this.phase()).toBe('COUNTDOWN')
    this.advance(TIMINGS.countdownMs)
    expect(this.phase()).toBe('LISTENING')
    expect(this.report('playing').ok).toBe(true)
  }

  /** From DJ_SELECTION all the way to LISTENING with a fresh track. Returns the track. */
  toListening(track?: Track): Track {
    const tracks = this.toTrackSelection(track ? [track, ...this.freshTracks(2)] : undefined)
    const chosen = track ?? tracks[0]!
    this.select(chosen)
    this.playClip()
    return chosen
  }

  buzz(playerId: string, buzzId = this.newId()): EngineResult {
    const windowId = this.round().buzzer.windowId ?? 'no-window'
    return this.cmd({ type: 'BUZZ', playerId, windowId, buzzId })
  }

  /** Buzz → BUZZ_LOCKED → ANSWERING. */
  buzzAndAnswerPhase(playerId: string): string {
    const r = this.buzz(playerId)
    if (!r.ok) throw new Error(`buzz rejected: ${r.error.code}`)
    expect(this.phase()).toBe('BUZZ_LOCKED')
    this.advance(TIMINGS.buzzLockedMs)
    expect(this.phase()).toBe('ANSWERING')
    const answer = this.priv(playerId).answer
    if (!answer) throw new Error('no answer state')
    return answer.attemptId
  }

  submit(playerId: string, answer: AnswerInput): EngineResult {
    const attemptId = this.priv(playerId).answer?.attemptId ?? 'none'
    return this.cmd({ type: 'SUBMIT_ANSWER', playerId, attemptId, answer })
  }

  /** Buzz, answer and wait out the result display. */
  answerFully(playerId: string, answer: AnswerInput): void {
    this.buzzAndAnswerPhase(playerId)
    const r = this.submit(playerId, answer)
    if (!r.ok) throw new Error(`answer rejected: ${r.error.code}`)
    expect(this.phase()).toBe('ANSWER_VALIDATION')
  }

  /** From TRACK_REVEAL (or any later timed phase) to the next DJ_SELECTION / GAME_COMPLETE. */
  finishRound(): void {
    while (this.phase() === 'TRACK_REVEAL' || this.phase() === 'ROUND_COMPLETE') this.next()
  }
}

export function correctAnswer(track: Track): AnswerInput {
  return { title: track.title, artist: track.artists[0]!, year: String(track.originalYear) }
}

/** Ambiguous ("close") spelling of makeTrack(0)'s title 'Bohemian Rhapsody'. */
export const CLOSE_TITLE = 'Bohemyan Rapsodee'

export function keyOf(track: Track): AnswerKey {
  return {
    title: track.title,
    titleAliases: track.titleAliases,
    artists: track.artists,
    artistAliases: track.artistAliases,
    year: track.originalYear,
  }
}
