import { DEFAULT_ROOM_SETTINGS, type PrivatePlayerState, type PublicRoomState } from '@firstbeat/shared'

export function publicState(overrides: Partial<PublicRoomState> = {}): PublicRoomState {
  return {
    version: 1,
    serverNow: 1_000_000,
    roomId: 'room-1',
    code: 'Q7F8K',
    phase: 'LOBBY',
    suspendedPhase: null,
    recoveryReason: null,
    phaseStartedAt: 0,
    deadline: null,
    settings: DEFAULT_ROOM_SETTINGS,
    players: [
      { id: 'p1', name: 'Karl', avatar: { emoji: '🎧', hue: 262 }, isHost: true, isDj: false, connected: true, score: 0, seat: 0, latencyMs: null, streak: 0 },
    ],
    hostId: 'p1',
    spectatorCount: 0,
    playbackSetup: { mode: 'manual', controller: { kind: 'dj' }, status: 'ready', isRealAudio: true },
    gameNumber: 0,
    totalRounds: 20,
    round: null,
    previousRanks: {},
    results: null,
    canStart: { ok: false, blockers: ['NOT_ENOUGH_PLAYERS'] },
    ...overrides,
  }
}

export function privateState(overrides: Partial<PrivatePlayerState> = {}): PrivatePlayerState {
  return {
    version: 1,
    playerId: 'p1',
    isHost: true,
    isDj: false,
    isPlaybackController: false,
    canBuzz: false,
    buzzBlockedReason: 'not_open',
    dj: null,
    answer: null,
    myAttempts: [],
    disputable: [],
    ...overrides,
  }
}
