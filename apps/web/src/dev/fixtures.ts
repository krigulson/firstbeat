/**
 * DEV-ONLY fixture snapshots for the screen gallery (/dev/screens). Shapes follow
 * packages/shared/src/state.ts exactly so every screen renders as it would from the server.
 */
import {
  DEFAULT_ROOM_SETTINGS,
  type GamePhase,
  type PrivatePlayerState,
  type PublicPlayer,
  type PublicRoomState,
  type PublicRound,
  type ReactionEmoji,
  type RevealInfo,
  type RoomSettings,
  type SpectatorState,
  type TrackCandidate,
} from '@firstbeat/shared'
import type { ManualPrompt } from '@/stores/playback'

export interface Fixture {
  id: string
  label: string
  kind: 'phone' | 'tv'
  role: 'player' | 'spectator'
  public: PublicRoomState
  private: PrivatePlayerState | null
  spectator?: SpectatorState | null
  lastReveal?: { roundNumber: number; reveal: RevealInfo } | null
  manual?: {
    commandId: string
    roundNumber: number
    source: { kind: 'manual'; cue: { title: string; artists: string[]; startMs: number } }
    clip: { startMs: number; durationMs: number }
  } | null
  manualPrompt?: ManualPrompt
  /** Emoji reactions the gallery replays every few seconds (preview of the reaction layer). */
  reactions?: Array<{ playerId: string; emoji: ReactionEmoji }>
}

const PLAYERS: PublicPlayer[] = [
  { id: 'p1', name: 'Karl', avatar: { emoji: '🎧', hue: 262 }, isHost: true, isDj: false, connected: true, score: 45, seat: 0, latencyMs: 38, streak: 0 },
  { id: 'p2', name: 'Liis', avatar: { emoji: '🦄', hue: 315 }, isHost: false, isDj: false, connected: true, score: 40, seat: 1, latencyMs: 52, streak: 3 },
  { id: 'p3', name: 'Martin', avatar: { emoji: '🎸', hue: 190 }, isHost: false, isDj: false, connected: true, score: 35, seat: 2, latencyMs: 61, streak: 0 },
  { id: 'p4', name: 'Ellise', avatar: { emoji: '🌈', hue: 340 }, isHost: false, isDj: false, connected: true, score: 25, seat: 3, latencyMs: 44, streak: 0 },
  { id: 'p5', name: 'Rasmus', avatar: { emoji: '🐯', hue: 32 }, isHost: false, isDj: false, connected: true, score: 20, seat: 4, latencyMs: 70, streak: 0 },
  { id: 'p6', name: 'Kertu', avatar: { emoji: '🎤', hue: 140 }, isHost: false, isDj: false, connected: false, score: 15, seat: 5, latencyMs: null, streak: 0 },
]

const SUGGESTIONS: TrackCandidate[] = [
  { id: 'builtin:tiktok', title: 'TiK ToK', artists: ['Kesha'], year: 2009, yearReliability: 'reliable', durationMs: 199_000, artworkUrl: null },
  { id: 'builtin:imyours', title: "I'm Yours", artists: ['Jason Mraz'], year: 2008, yearReliability: 'reliable', durationMs: 242_000, artworkUrl: null },
  { id: 'builtin:halo', title: 'Halo', artists: ['Beyoncé'], year: 2008, yearReliability: 'approximate', durationMs: 261_000, artworkUrl: null },
  { id: 'builtin:hips', title: "Hips Don't Lie", artists: ['Shakira', 'Wyclef Jean'], year: 2006, yearReliability: 'reliable', durationMs: 218_000, artworkUrl: null },
]

function settings(overrides: Partial<RoomSettings> = {}): RoomSettings {
  return {
    ...DEFAULT_ROOM_SETTINGS,
    roomName: 'Laupäeva muusikaviktoriin',
    categoryIds: ['2000s'],
    rounds: 15,
    clipDurationSec: 15,
    ...overrides,
  }
}

function players(opts: { djId?: string | null; scores?: Partial<Record<string, number>> } = {}): PublicPlayer[] {
  return PLAYERS.map((p) => ({ ...p, isDj: p.id === opts.djId, score: opts.scores?.[p.id] ?? p.score }))
}

function reveal(): RevealInfo {
  return {
    track: { title: "Hips Don't Lie", artists: ['Shakira', 'Wyclef Jean'], year: 2006, yearReliability: 'reliable', artworkUrl: null, attribution: null },
    clip: { startMs: 61_000, durationMs: 15_000, strategy: 'random_window' },
    attempts: [
      {
        attemptId: 'a1',
        playerId: 'p2',
        answer: { title: "Hips Don't Lie", artist: 'Shakira', year: '2005' },
        verdicts: { title: 'correct', artist: 'correct', year: 'incorrect' },
        points: 15,
      },
      { attemptId: 'a2', playerId: 'p4', answer: { year: '2007' }, verdicts: { year: 'incorrect' }, points: 0 },
    ],
    roundPoints: { p2: 15 },
    nextDjId: 'p2',
    votes: [],
    fact: {
      text: '"Hips Don\'t Lie" is a song by Colombian singer Shakira featuring Wyclef Jean. It became the best-selling single of the 21st century at the time.',
      about: 'song',
      lang: 'en',
      source: { label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Hips_Don%27t_Lie' },
    },
    endReason: 'time_expired',
  }
}

interface Build {
  now: number
  phase: GamePhase
  meId: string | null
  djId?: string
  round?: Partial<PublicRound> | null
  deadlineIn?: number | null
  settingsOverrides?: Partial<RoomSettings>
  priv?: Partial<PrivatePlayerState>
  scores?: Partial<Record<string, number>>
  extra?: Partial<PublicRoomState>
}

function build(b: Build): { public: PublicRoomState; private: PrivatePlayerState | null } {
  const s = settings(b.settingsOverrides)
  const djId = b.djId ?? 'p3'
  const inGame = b.phase !== 'LOBBY'
  const round: PublicRound | null =
    inGame && b.round !== null
      ? {
          number: 3,
          djId,
          categoryIds: s.categoryIds,
          criteria: [
            { id: 'title', points: 10, status: 'open', awardedTo: null },
            { id: 'artist', points: 5, status: 'open', awardedTo: null },
            { id: 'year', points: 5, status: 'open', awardedTo: null },
          ],
          trackSelected: true,
          autoSelected: false,
          clipDurationMs: s.clipDurationSec * 1000,
          playback: { mode: s.playbackMode, status: 'playing', positionMs: 7_000, updatedAt: b.now, isRealAudio: s.playbackMode === 'manual', errorCode: null },
          buzzer: { open: false, windowId: null, eligiblePlayerIds: [], closesAt: null },
          activeBuzz: null,
          answeringPlayerId: null,
          attempts: [],
          reveal: null,
          ...b.round,
        }
      : null
  const pub: PublicRoomState = {
    version: 42,
    serverNow: b.now,
    roomId: 'room-dev',
    code: 'Q7F8K',
    phase: b.phase,
    suspendedPhase: null,
    recoveryReason: null,
    phaseStartedAt: b.now - 1_000,
    deadline: b.deadlineIn == null ? null : b.now + b.deadlineIn,
    settings: s,
    players: players({ djId: inGame ? djId : null, scores: b.scores }),
    hostId: 'p1',
    spectatorCount: 1,
    spectators: [{ id: 's1', connected: true }],
    playbackSetup: {
      mode: s.playbackMode,
      controller: s.playbackMode === 'manual' ? { kind: 'dj' } : { kind: 'participant', id: 'p1', name: 'Karl', connected: true },
      status: 'ready',
      isRealAudio: s.playbackMode === 'manual',
    },
    gameNumber: 1,
    totalRounds: s.rounds,
    round,
    previousRanks: { p1: 2, p2: 1, p3: 3, p4: 5, p5: 4, p6: 6 },
    results: null,
    canStart: { ok: true, blockers: [] },
    ...b.extra,
  }
  const me = pub.players.find((p) => p.id === b.meId)
  const priv: PrivatePlayerState | null = me
    ? {
        version: 42,
        playerId: me.id,
        isHost: me.isHost,
        isDj: me.isDj,
        isPlaybackController: s.playbackMode === 'manual' ? me.isDj : me.id === 'p1',
        canBuzz: false,
        buzzBlockedReason: me.isDj ? 'is_dj' : 'not_open',
        dj: null,
        answer: null,
        myAttempts: [],
        disputable: [],
        ...b.priv,
      }
    : null
  return { public: pub, private: priv }
}

const listeningRound = (now: number): Partial<PublicRound> => ({
  buzzer: { open: true, windowId: 'w1', eligiblePlayerIds: ['p1', 'p2', 'p4', 'p5'], closesAt: now + 13_000 },
})

export function buildFixtures(now: number): Fixture[] {
  const list: Fixture[] = []
  const phone = (id: string, label: string, f: ReturnType<typeof build>, rest: Partial<Fixture> = {}) =>
    list.push({ id, label, kind: 'phone', role: 'player', ...f, ...rest })
  const tv = (id: string, label: string, f: ReturnType<typeof build>, rest: Partial<Fixture> = {}) =>
    list.push({
      id,
      label,
      kind: 'tv',
      role: 'spectator',
      public: f.public,
      private: null,
      spectator: { spectatorId: 's1', isPlaybackController: false },
      ...rest,
    })
  const manualCue = {
    commandId: 'c1',
    roundNumber: 3,
    source: { kind: 'manual' as const, cue: { title: "Hips Don't Lie", artists: ['Shakira', 'Wyclef Jean'], startMs: 61_000 } },
    clip: { startMs: 61_000, durationMs: 15_000 },
  }
  const lastReveal = { roundNumber: 2, reveal: reveal() }

  // ── Lobby ──
  const lobbyExtra = { canStart: { ok: false, blockers: ['PLAYBACK_NOT_READY' as const] } }
  phone('lobby-host', 'Lobby — host', build({ now, phase: 'LOBBY', meId: 'p1', scores: { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 } }))
  phone(
    'lobby-host-blocked',
    'Lobby — host, demo mode blocked',
    build({ now, phase: 'LOBBY', meId: 'p1', settingsOverrides: { playbackMode: 'demo' }, extra: lobbyExtra, scores: { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 } }),
  )
  phone('lobby-guest', 'Lobby — guest', build({ now, phase: 'LOBBY', meId: 'p2', scores: { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 } }))

  // ── DJ ──
  phone('dj-announce', 'DJ announce — others', build({ now, phase: 'DJ_SELECTION', meId: 'p2', deadlineIn: 2_500, round: { trackSelected: false } }))
  phone('dj-announce-me', 'DJ announce — I am DJ', build({ now, phase: 'DJ_SELECTION', meId: 'p2', djId: 'p2', deadlineIn: 2_500, round: { trackSelected: false } }))
  phone(
    'pick-dj',
    'Track selection — DJ',
    build({
      now,
      phase: 'TRACK_SELECTION',
      meId: 'p2',
      djId: 'p2',
      deadlineIn: 24_000,
      round: { trackSelected: false },
      priv: {
        dj: {
          roundNumber: 3,
          suggestions: SUGGESTIONS.slice(0, 3),
          suggestionsStatus: 'ready',
          customEntryAllowed: true,
          selectedTrack: null,
          clip: null,
          reviews: [],
        },
      },
    }),
    { lastReveal },
  )
  phone('wait-dj', 'Waiting for DJ — guesser', build({ now, phase: 'TRACK_SELECTION', meId: 'p2', deadlineIn: 21_000, round: { trackSelected: false } }))

  // ── Playback ──
  phone('preparing', 'Preparing playback — guesser', build({ now, phase: 'PREPARING_PLAYBACK', meId: 'p2', deadlineIn: 60_000, round: { playback: { mode: 'manual', status: 'preparing', positionMs: 0, updatedAt: now, isRealAudio: true, errorCode: null } } }))
  phone(
    'preparing-manual-dj',
    'Preparing — manual DJ cue card',
    build({ now, phase: 'PREPARING_PLAYBACK', meId: 'p2', djId: 'p2', deadlineIn: 60_000 }),
    { manual: manualCue, manualPrompt: 'cue' },
  )
  phone(
    'preparing-demo-controller',
    'Preparing — demo device needs sound unlock',
    build({ now, phase: 'PREPARING_PLAYBACK', meId: 'p1', settingsOverrides: { playbackMode: 'demo' }, deadlineIn: 12_000 }),
  )
  phone('countdown', 'Countdown 3-2-1', build({ now, phase: 'COUNTDOWN', meId: 'p2', deadlineIn: 4_400 }))
  phone(
    'countdown-manual-dj',
    'Countdown — manual DJ',
    build({ now, phase: 'COUNTDOWN', meId: 'p2', djId: 'p2', deadlineIn: 2_600 }),
    { manual: manualCue, manualPrompt: 'countdown' },
  )

  // ── Listening / buzzing ──
  phone(
    'listening',
    'Listening — buzzer ready',
    build({ now, phase: 'LISTENING', meId: 'p2', deadlineIn: 13_000, round: listeningRound(now), priv: { canBuzz: true, buzzBlockedReason: null } }),
  )
  phone('listening-dj-demo', 'Listening — DJ (demo mode)', build({ now, phase: 'LISTENING', meId: 'p3', settingsOverrides: { playbackMode: 'demo' }, deadlineIn: 13_000, round: listeningRound(now) }))
  phone(
    'listening-manual-dj',
    'Listening — manual DJ PLAY NOW',
    build({ now, phase: 'LISTENING', meId: 'p2', djId: 'p2', deadlineIn: 13_000, round: listeningRound(now) }),
    { manual: manualCue, manualPrompt: 'play' },
  )
  const lockedRound: Partial<PublicRound> = {
    activeBuzz: { playerId: 'p4', acceptedAt: now - 200, reactionMs: 1834 },
    answeringPlayerId: 'p4',
    playback: { mode: 'manual', status: 'paused', positionMs: 7_400, updatedAt: now, isRealAudio: true, errorCode: null },
  }
  phone('buzz-locked', 'Buzz locked — someone else', build({ now, phase: 'BUZZ_LOCKED', meId: 'p2', deadlineIn: 1_200, round: lockedRound }))
  phone(
    'buzz-locked-me',
    'Buzz locked — I was fastest',
    build({ now, phase: 'BUZZ_LOCKED', meId: 'p2', deadlineIn: 1_200, round: { ...lockedRound, activeBuzz: { playerId: 'p2', acceptedAt: now, reactionMs: 1210 }, answeringPlayerId: 'p2' } }),
  )
  phone(
    'buzz-locked-manual-dj',
    'Buzz locked — manual DJ PAUSE NOW',
    build({ now, phase: 'BUZZ_LOCKED', meId: 'p3', deadlineIn: 1_200, round: lockedRound }),
    { manual: manualCue, manualPrompt: 'pause' },
  )

  // ── Answering ──
  const answerOptions = {
    title: ['Whenever, Wherever', "Hips Don't Lie", 'Crazy in Love', 'Waka Waka', 'Toxic', 'La Tortura'],
    artist: ['Jennifer Lopez', 'Beyoncé', 'Shakira', 'Rihanna', 'Pitbull', 'Ricky Martin'],
  }
  const answerRound: Partial<PublicRound> = { ...lockedRound, activeBuzz: { playerId: 'p2', acceptedAt: now, reactionMs: 1210 }, answeringPlayerId: 'p2' }
  phone(
    'answering',
    'Answering — me',
    build({
      now,
      phase: 'ANSWERING',
      meId: 'p2',
      deadlineIn: 12_000,
      round: answerRound,
      priv: { answer: { attemptId: 'a1', criteria: ['title', 'artist', 'year'], deadline: now + 12_000, submitted: false, options: answerOptions } },
    }),
  )
  phone('wait-answer', 'Waiting for answer — others', build({ now, phase: 'ANSWERING', meId: 'p5', deadlineIn: 11_000, round: answerRound }))

  // ── Validation ──
  phone(
    'validation-review-dj',
    'Validation — DJ reviews a close answer',
    build({
      now,
      phase: 'ANSWER_VALIDATION',
      meId: 'p3',
      deadlineIn: 16_000,
      round: { ...answerRound, attempts: [{ attemptId: 'a1', playerId: 'p2', verdicts: { title: 'correct' }, points: 10, speedBonus: 0, penalty: 0, pendingReview: true }] },
      priv: {
        dj: {
          roundNumber: 3,
          suggestions: [],
          suggestionsStatus: 'ready',
          customEntryAllowed: false,
          selectedTrack: SUGGESTIONS[3]!,
          clip: { startMs: 61_000, durationMs: 15_000, strategy: 'random_window' },
          reviews: [{ reviewId: 'r1', playerId: 'p2', criterion: 'artist', submitted: 'Shakria', expected: 'Shakira', deadline: now + 16_000 }],
        },
      },
    }),
  )
  phone(
    'validation-checking',
    'Validation — waiting for DJ',
    build({
      now,
      phase: 'ANSWER_VALIDATION',
      meId: 'p5',
      deadlineIn: 16_000,
      round: { ...answerRound, attempts: [{ attemptId: 'a1', playerId: 'p2', verdicts: { title: 'correct' }, points: 10, speedBonus: 0, penalty: 0, pendingReview: true }] },
    }),
  )
  const doneAttempt = { attemptId: 'a1', playerId: 'p2', verdicts: { title: 'correct', artist: 'correct', year: 'incorrect' } as const, points: 15, speedBonus: 0, penalty: 0, pendingReview: false }
  phone(
    'validation-result-me',
    'Validation — my result (+15)',
    build({
      now,
      phase: 'ANSWER_VALIDATION',
      meId: 'p2',
      deadlineIn: 2_000,
      round: {
        ...answerRound,
        attempts: [doneAttempt],
        criteria: [
          { id: 'title', points: 10, status: 'awarded', awardedTo: 'p2' },
          { id: 'artist', points: 5, status: 'awarded', awardedTo: 'p2' },
          { id: 'year', points: 5, status: 'open', awardedTo: null },
        ],
      },
      priv: { myAttempts: [{ attemptId: 'a1', answer: { title: "Hips Don't Lie", artist: 'Shakira', year: '2005' }, awaitingVote: [] }] },
    }),
  )
  phone(
    'validation-wrong',
    'Validation — wrong answer',
    build({
      now,
      phase: 'ANSWER_VALIDATION',
      meId: 'p5',
      deadlineIn: 2_000,
      round: { ...answerRound, answeringPlayerId: 'p4', attempts: [{ ...doneAttempt, playerId: 'p4', verdicts: { title: 'incorrect', year: 'incorrect' }, points: 0 }] },
    }),
  )

  // ── Steal ──
  const stealRound: Partial<PublicRound> = {
    criteria: [
      { id: 'title', points: 10, status: 'awarded', awardedTo: 'p2' },
      { id: 'artist', points: 5, status: 'open', awardedTo: null },
      { id: 'year', points: 5, status: 'open', awardedTo: null },
    ],
    buzzer: { open: true, windowId: 'w2', eligiblePlayerIds: ['p1', 'p4', 'p5'], closesAt: now + 8_000 },
    playback: { mode: 'manual', status: 'playing', positionMs: 9_000, updatedAt: now, isRealAudio: true, errorCode: null },
  }
  phone('steal-eligible', 'Steal — eligible', build({ now, phase: 'STEAL', meId: 'p4', deadlineIn: 8_000, round: stealRound, priv: { canBuzz: true, buzzBlockedReason: null } }))
  phone('steal-not-eligible', 'Steal — not eligible', build({ now, phase: 'STEAL', meId: 'p2', deadlineIn: 8_000, round: stealRound, priv: { canBuzz: false, buzzBlockedReason: 'already_buzzed' } }))

  // ── Reveal / leaderboard / results ──
  const revealRound: Partial<PublicRound> = { reveal: reveal(), attempts: [doneAttempt], playback: { mode: 'manual', status: 'stopped', positionMs: 15_000, updatedAt: now, isRealAudio: true, errorCode: null } }
  phone('reveal', 'Track reveal', build({ now, phase: 'TRACK_REVEAL', meId: 'p2', deadlineIn: 7_000, round: revealRound, scores: { p2: 55 } }))
  const voteRound: Partial<PublicRound> = {
    ...revealRound,
    reveal: {
      ...reveal(),
      votes: [
        { voteId: 'v1', attemptId: 'a2', playerId: 'p4', criterion: 'artist', submitted: 'Shakra', expected: 'Shakira, Wyclef Jean', kind: 'close', yesBy: ['p3'], noBy: [], result: 'open', points: 0 },
        { voteId: 'v2', attemptId: 'a1', playerId: 'p2', criterion: 'year', submitted: '2005', expected: '2006', kind: 'dispute', yesBy: [], noBy: ['p5', 'p6'], result: 'rejected', points: 0 },
      ],
    },
  }
  phone('reveal-vote', 'Track reveal — players vote', build({ now, phase: 'TRACK_REVEAL', meId: 'p5', deadlineIn: 9_000, round: voteRound, scores: { p2: 55 } }))
  phone(
    'reveal-dispute',
    'Track reveal — dispute my answer',
    build({ now, phase: 'TRACK_REVEAL', meId: 'p2', deadlineIn: 7_000, round: revealRound, scores: { p2: 55 }, priv: { disputable: [{ attemptId: 'a1', criterion: 'year' }] } }),
  )
  phone('round-complete', 'Round complete leaderboard', build({ now, phase: 'ROUND_COMPLETE', meId: 'p2', deadlineIn: 4_500, round: revealRound, scores: { p2: 55 } }))
  const results = {
    gameNumber: 1,
    finishedAt: now,
    roundsPlayed: 15,
    songs: [
      { title: "Hips Don't Lie", artists: ['Shakira', 'Wyclef Jean'], year: 2006 },
      { title: 'Mere lapsed', artists: ['Koit Toome'], year: 1998 },
      { title: 'Bohemian Rhapsody', artists: ['Queen'], year: 1975 },
    ],
    ranking: [
      { playerId: 'p2', rank: 1, score: 120 },
      { playerId: 'p1', rank: 2, score: 105 },
      { playerId: 'p3', rank: 3, score: 90 },
      { playerId: 'p4', rank: 4, score: 60 },
      { playerId: 'p5', rank: 5, score: 45 },
      { playerId: 'p6', rank: 6, score: 15 },
    ],
    stats: [],
    highlights: {
      fastestCorrect: { playerId: 'p4', ms: 912 },
      mostCorrect: { playerId: 'p2', count: 14 },
      longestStreak: { playerId: 'p1', length: 5 },
      bestAccuracy: { playerId: 'p3', accuracy: 0.86 },
    },
  }
  const finalScores = { p1: 105, p2: 120, p3: 90, p4: 60, p5: 45, p6: 15 }
  phone('final-host', 'Final results — host', build({ now, phase: 'GAME_COMPLETE', meId: 'p1', round: null, scores: finalScores, extra: { results } }))
  phone('final-guest', 'Final results — winner', build({ now, phase: 'GAME_COMPLETE', meId: 'p2', round: null, scores: finalScores, extra: { results } }))

  // ── Suspended / ended ──
  phone('paused-host', 'Paused — host controls', build({ now, phase: 'PAUSED', meId: 'p1', extra: { suspendedPhase: 'LISTENING' } }))
  phone(
    'recovering-guest',
    'Recovering — playback device lost',
    build({ now, phase: 'RECOVERING', meId: 'p2', settingsOverrides: { playbackMode: 'demo' }, extra: { suspendedPhase: 'PREPARING_PLAYBACK', recoveryReason: 'playback_controller_lost' } }),
  )
  phone('aborted', 'Room closed', build({ now, phase: 'ABORTED', meId: 'p2', round: null }))

  // ── TV ──
  tv('tv-lobby', 'TV — lobby', build({ now, phase: 'LOBBY', meId: null, scores: { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 } }))
  tv('tv-dj-announce', 'TV — new round intro', build({ now, phase: 'DJ_SELECTION', meId: null, deadlineIn: 2_500, round: { trackSelected: false } }))
  tv('tv-buzz', 'TV — buzz flash', build({ now, phase: 'BUZZ_LOCKED', meId: null, deadlineIn: 1_200, round: lockedRound }))
  tv('tv-pick', 'TV — DJ picking', build({ now, phase: 'TRACK_SELECTION', meId: null, deadlineIn: 21_000, round: { trackSelected: false } }))
  tv('tv-countdown', 'TV — countdown', build({ now, phase: 'COUNTDOWN', meId: null, deadlineIn: 4_400 }))
  tv('tv-listening', 'TV — listening (concept)', build({ now, phase: 'LISTENING', meId: null, deadlineIn: 13_000, round: listeningRound(now) }))
  tv('tv-answering', 'TV — answering', build({ now, phase: 'ANSWERING', meId: null, deadlineIn: 11_000, round: answerRound }))
  tv('tv-validation', 'TV — answer result', build({ now, phase: 'ANSWER_VALIDATION', meId: null, deadlineIn: 2_000, round: { ...answerRound, attempts: [doneAttempt] } }))
  tv('tv-reveal-vote', 'TV — reveal with a vote', build({ now, phase: 'TRACK_REVEAL', meId: null, deadlineIn: 9_000, round: voteRound, scores: { p2: 55 } }))
  const demoReactions: Fixture['reactions'] = [
    { playerId: 'p2', emoji: '🔥' },
    { playerId: 'p3', emoji: '😂' },
    { playerId: 'p4', emoji: '🔥' },
    { playerId: 'p5', emoji: '🎉' },
    { playerId: 'p2', emoji: '😱' },
    { playerId: 'p6', emoji: '👏' },
  ]
  tv('tv-reactions', 'TV — reveal with reactions', build({ now, phase: 'TRACK_REVEAL', meId: null, deadlineIn: 7_000, round: revealRound, scores: { p2: 55 } }), { reactions: demoReactions })
  phone('reactions', 'Listening — reactions open', build({ now, phase: 'LISTENING', meId: 'p2', deadlineIn: 13_000, round: listeningRound(now), priv: { canBuzz: true, buzzBlockedReason: null } }), { reactions: demoReactions })
  tv('tv-reveal', 'TV — reveal', build({ now, phase: 'TRACK_REVEAL', meId: null, deadlineIn: 7_000, round: revealRound, scores: { p2: 55 } }))
  tv('tv-round-complete', 'TV — round complete', build({ now, phase: 'ROUND_COMPLETE', meId: null, deadlineIn: 4_500, round: revealRound, scores: { p2: 55 } }), { lastReveal })
  tv('tv-final', 'TV — podium', build({ now, phase: 'GAME_COMPLETE', meId: null, round: null, scores: finalScores, extra: { results } }))
  tv(
    'tv-demo-sound',
    'TV — demo playback device (enable sound)',
    build({ now, phase: 'LOBBY', meId: null, settingsOverrides: { playbackMode: 'demo' }, scores: { p1: 0, p2: 0, p3: 0, p4: 0, p5: 0, p6: 0 } }),
    { spectator: { spectatorId: 's1', isPlaybackController: true } },
  )

  return list
}
