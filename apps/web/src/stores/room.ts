/**
 * Room connection + authoritative snapshot store.
 *
 * - Socket.IO with `auth: { token }`; identity comes from the token only.
 * - Full snapshots (`state:public` / `state:private` / `state:spectator`); older versions are ignored.
 * - `room:sync` after every (re)connect.
 * - Server clock offset from repeated `clock:ping` samples (`estimateClockOffset`).
 * - Typed action helpers: every ClientToServer event → Promise with i18n'd errors.
 */
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { io, type Socket } from 'socket.io-client'
import {
  computeClockSample,
  estimateClockOffset,
  type Ack,
  type AnswerInput,
  type CriterionId,
  type ReactionEmoji,
  type QueuedTrack,
  type RoomReaction,
  type ClientToServerEvents,
  type ClockSample,
  type CustomTrackInput,
  type GameEvent,
  type PlaybackCommand,
  type PlaybackReport,
  type PlayerProfileInput,
  type PrivatePlayerState,
  type PublicRoomState,
  type RevealInfo,
  type RoomSettingsPatch,
  type LiveSettingsPatch,
  type ServerToClientEvents,
  type SpectatorState,
  type SyncPayload,
  type TrackCandidate,
} from '@firstbeat/shared'
import { AppError, isClientErrorCode, toAppError, type ClientErrorCode } from '@/i18n/errors'
import { serverOrigin } from '@/lib/api'
import { randomId } from '@/lib/ids'
import { playerById } from '@/lib/game'
import { useSessionsStore, type SessionRole } from './sessions'
import { useToastStore } from './toasts'

export type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  /** Another connection took over this session. */
  | 'replaced'
  /** Kicked / room closed / left. */
  | 'ended'
  /** Token rejected by the server (expired / unknown room). */
  | 'unauthorized'

export type EndedReason = 'kicked' | 'room_closed' | 'left'

type ClientEvent = keyof ClientToServerEvents
type EventParams<E extends ClientEvent> = Parameters<ClientToServerEvents[E]>
/** Payload arguments of an event (everything before the ack callback). */
export type EventArgs<E extends ClientEvent> = EventParams<E> extends [...infer A, unknown] ? A : never
type AckResponse<E extends ClientEvent> = EventParams<E> extends [...unknown[], (res: infer R) => void] ? R : never
/** Success payload of an event's ack. */
export type AckData<E extends ClientEvent> = Extract<AckResponse<E>, { ok: true }> extends { data: infer D } ? D : never

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: AppError }

export interface ActionOptions {
  /** Don't toast these error codes (true = never toast). */
  silent?: boolean | ClientErrorCode[]
}

export interface QueuedGameEvent {
  id: number
  receivedAt: number
  event: GameEvent
}

export const ACK_TIMEOUT_MS = 8_000
const CLOCK_SAMPLE_LIMIT = 12
const CLOCK_RESAMPLE_MS = 20_000
const EVENT_QUEUE_LIMIT = 40
const AUTH_ERRORS = new Set(['UNAUTHORIZED', 'ROOM_NOT_FOUND', 'ROOM_CLOSED', 'PLAYER_NOT_FOUND'])

/** Factory seam so tests can inject a fake socket. */
export type SocketFactory = (token: string) => RoomSocket

export const defaultSocketFactory: SocketFactory = (token) =>
  io(serverOrigin() || undefined, {
    path: '/socket.io',
    auth: { token },
    autoConnect: false,
    reconnection: true,
    reconnectionDelay: 500,
    reconnectionDelayMax: 5_000,
    randomizationFactor: 0.5,
    timeout: 10_000,
  }) as RoomSocket

/** A reaction on screen; removed after REACTION_TTL_MS. */
export interface ShownReaction extends RoomReaction {
  key: string
  receivedAt: number
}
const REACTION_TTL_MS = 3_200
/** At most this many reactions fly at once (the oldest make room). */
const REACTION_LIMIT = 24

export const useRoomStore = defineStore('room', () => {
  const toasts = useToastStore()

  // ── connection ──
  const code = ref<string | null>(null)
  const role = ref<SessionRole | null>(null)
  const participantId = ref<string | null>(null)
  const status = ref<ConnectionStatus>('idle')
  const endedReason = ref<EndedReason | null>(null)
  const hasSynced = ref(false)
  /** Dev gallery: snapshots come from fixtures, actions never reach a server. */
  const fixtureMode = ref(false)

  // ── snapshots ──
  const publicState = shallowRef<PublicRoomState | null>(null)
  const privateState = shallowRef<PrivatePlayerState | null>(null)
  const spectatorState = shallowRef<SpectatorState | null>(null)
  /** The most recent round reveal (kept after the round moves on, for "+15 points!" moments). */
  const lastReveal = shallowRef<{ roundNumber: number; reveal: RevealInfo } | null>(null)

  // ── clock ──
  const clockSamples = shallowRef<ClockSample[]>([])
  /** serverNow − clientNow in ms. */
  const clockOffset = ref(0)
  const clockRtt = ref<number | null>(null)
  const clockSynced = ref(false)

  // ── events ──
  const events = shallowRef<QueuedGameEvent[]>([])
  let eventSeq = 1
  const eventListeners = new Set<(e: GameEvent) => void>()
  const playbackListeners = new Set<(c: PlaybackCommand) => void>()

  // ── my DJ queue (server-side; this is the last copy we were sent) ──
  const myQueue = shallowRef<QueuedTrack[]>([])
  async function refreshQueue(): Promise<void> {
    const res = await run('queue:get', [], { silent: true })
    if (res.ok) myQueue.value = res.data.queue
  }

  // ── emoji reactions (ephemeral, D-024) ──
  const reactions = shallowRef<ShownReaction[]>([])
  function pushReaction(r: RoomReaction): void {
    const shown: ShownReaction = { ...r, key: `${r.id}-${reactionSeq++}`, receivedAt: Date.now() }
    reactions.value = [...reactions.value.slice(-(REACTION_LIMIT - 1)), shown]
    setTimeout(() => {
      reactions.value = reactions.value.filter((x) => x.key !== shown.key)
    }, REACTION_TTL_MS)
  }
  let reactionSeq = 0

  let socket: RoomSocket | null = null
  let socketFactory: SocketFactory = defaultSocketFactory
  let clockTimer: ReturnType<typeof setInterval> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let retryAttempt = 0
  let samplingClock = false

  // ───────────────────────────── derived ─────────────────────────────
  const phase = computed(() => publicState.value?.phase ?? null)
  const round = computed(() => publicState.value?.round ?? null)
  const me = computed(() => playerById(publicState.value, participantId.value))
  const isHost = computed(() => privateState.value?.isHost ?? (me.value?.isHost ?? false))
  const isDj = computed(() => privateState.value?.isDj ?? (me.value?.isDj ?? false))
  const isSpectator = computed(() => role.value === 'spectator')
  const isPlaybackController = computed(
    () => privateState.value?.isPlaybackController ?? spectatorState.value?.isPlaybackController ?? false,
  )
  const dj = computed(() => playerById(publicState.value, round.value?.djId))
  const host = computed(() => playerById(publicState.value, publicState.value?.hostId))

  function serverNow(): number {
    return Date.now() + clockOffset.value
  }

  /** Converts a server timestamp to the local clock. */
  function toClientTime(serverTime: number): number {
    return serverTime - clockOffset.value
  }

  // ───────────────────────────── snapshots ─────────────────────────────
  /** Returns false when the snapshot is older than the one held (ignored). */
  function applyPublic(next: PublicRoomState): boolean {
    const cur = publicState.value
    if (cur && cur.roomId === next.roomId && next.version < cur.version) return false
    publicState.value = next
    if (next.round?.reveal) lastReveal.value = { roundNumber: next.round.number, reveal: next.round.reveal }
    else if (next.phase === 'LOBBY') lastReveal.value = null
    if (!clockSynced.value) clockOffset.value = next.serverNow - Date.now()
    return true
  }

  function applyPrivate(next: PrivatePlayerState): boolean {
    const cur = privateState.value
    if (cur && cur.playerId === next.playerId && next.version < cur.version) return false
    privateState.value = next
    if (!participantId.value) participantId.value = next.playerId
    return true
  }

  function applySpectator(next: SpectatorState): void {
    spectatorState.value = next
    if (!participantId.value) participantId.value = next.spectatorId
  }

  function applySync(payload: SyncPayload): void {
    applyPublic(payload.public)
    if (payload.private) applyPrivate(payload.private)
    if (payload.spectator) applySpectator(payload.spectator)
    hasSynced.value = true
  }

  function pushEvent(event: GameEvent): void {
    events.value = [...events.value.slice(-(EVENT_QUEUE_LIMIT - 1)), { id: eventSeq++, receivedAt: Date.now(), event }]
    for (const fn of eventListeners) fn(event)
  }

  function onGameEvent(fn: (e: GameEvent) => void): () => void {
    eventListeners.add(fn)
    return () => eventListeners.delete(fn)
  }

  function onPlaybackCommand(fn: (c: PlaybackCommand) => void): () => void {
    playbackListeners.add(fn)
    return () => playbackListeners.delete(fn)
  }

  // ───────────────────────────── transport ─────────────────────────────
  function emitWithAck<E extends ClientEvent>(event: E, ...args: EventArgs<E>): Promise<AckData<E>> {
    return new Promise<AckData<E>>((resolve, reject) => {
      const s = socket
      if (fixtureMode.value || !s || !s.connected) {
        reject(new AppError('NOT_CONNECTED'))
        return
      }
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new AppError('TIMEOUT'))
      }, ACK_TIMEOUT_MS)
      const ack = (res: Ack<unknown>) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (res && res.ok) {
          resolve(res.data as AckData<E>)
        } else {
          const errCode = res?.error?.code
          reject(new AppError(isClientErrorCode(errCode) ? errCode : 'UNKNOWN', res?.error?.message))
        }
      }
      // socket.io's typed emit can't express "payload args + trailing ack" generically.
      const emit = s.emit.bind(s) as unknown as (ev: string, ...rest: unknown[]) => void
      emit(event, ...args, ack)
    })
  }

  async function run<E extends ClientEvent>(
    event: E,
    args: EventArgs<E>,
    options: ActionOptions = {},
  ): Promise<ActionResult<AckData<E>>> {
    try {
      const data = await emitWithAck(event, ...args)
      return { ok: true, data }
    } catch (e) {
      const error = toAppError(e)
      const silent = options.silent
      const quiet = silent === true || (Array.isArray(silent) && silent.includes(error.code))
      if (!quiet) toasts.error(error.userMessage)
      return { ok: false, error }
    }
  }

  // ───────────────────────────── clock ─────────────────────────────
  function addClockSample(sample: ClockSample): void {
    const samples = [...clockSamples.value, sample].slice(-CLOCK_SAMPLE_LIMIT)
    clockSamples.value = samples
    const est = estimateClockOffset(samples)
    if (est) {
      clockOffset.value = est.offset
      clockRtt.value = est.rtt
      clockSynced.value = true
    }
  }

  async function sampleClock(count = 5, gapMs = 120): Promise<void> {
    if (samplingClock) return
    samplingClock = true
    try {
      for (let i = 0; i < count; i++) {
        if (!socket?.connected) break
        const sentAt = Date.now()
        try {
          const res = await emitWithAck('clock:ping', { clientSentAt: sentAt })
          addClockSample(computeClockSample(res.clientSentAt, res.serverNow, Date.now()))
        } catch {
          break
        }
        if (i < count - 1) await new Promise((r) => setTimeout(r, gapMs))
      }
    } finally {
      samplingClock = false
    }
  }

  // ───────────────────────────── lifecycle ─────────────────────────────
  async function sync(): Promise<boolean> {
    try {
      const payload = await emitWithAck('room:sync')
      applySync(payload)
      return true
    } catch (e) {
      const err = toAppError(e)
      if (AUTH_ERRORS.has(err.code)) markUnauthorized()
      return false
    }
  }

  function clearTimers(): void {
    if (clockTimer) clearInterval(clockTimer)
    clockTimer = null
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
  }

  function teardownSocket(): void {
    clearTimers()
    if (socket) {
      socket.removeAllListeners()
      socket.io.removeAllListeners()
      socket.disconnect()
    }
    socket = null
  }

  function markUnauthorized(): void {
    if (code.value && role.value) useSessionsStore().remove(code.value, role.value)
    status.value = 'unauthorized'
    teardownSocket()
  }

  function scheduleManualRetry(): void {
    if (retryTimer || !socket) return
    const delay = Math.min(5_000, 500 * 2 ** retryAttempt) * (0.75 + Math.random() * 0.5)
    retryAttempt++
    status.value = 'reconnecting'
    retryTimer = setTimeout(() => {
      retryTimer = null
      socket?.connect()
    }, delay)
  }

  function bindSocket(s: RoomSocket): void {
    s.on('connect', () => {
      retryAttempt = 0
      status.value = 'connected'
      void sync()
      void sampleClock()
      if (clockTimer) clearInterval(clockTimer)
      clockTimer = setInterval(() => void sampleClock(2), CLOCK_RESAMPLE_MS)
    })
    s.on('connect_error', (err: Error) => {
      if (AUTH_ERRORS.has(err.message)) {
        markUnauthorized()
        return
      }
      // A middleware rejection leaves the socket inactive: socket.io won't retry by itself.
      if (!s.active) scheduleManualRetry()
      else status.value = hasSynced.value ? 'reconnecting' : 'connecting'
    })
    s.on('disconnect', (reason) => {
      if (clockTimer) clearInterval(clockTimer)
      clockTimer = null
      if (status.value === 'replaced' || status.value === 'ended' || status.value === 'unauthorized') return
      if (reason === 'io client disconnect') {
        status.value = 'idle'
        return
      }
      if (reason === 'io server disconnect') scheduleManualRetry()
      else status.value = 'reconnecting'
    })
    s.on('state:public', (state) => void applyPublic(state))
    s.on('state:private', (state) => void applyPrivate(state))
    s.on('state:spectator', (state) => applySpectator(state))
    s.on('game:event', (event) => pushEvent(event))
    s.on('room:reaction', (reaction) => pushReaction(reaction))
    s.on('playback:command', (command) => {
      for (const fn of playbackListeners) fn(command)
    })
    s.on('session:replaced', () => {
      status.value = 'replaced'
      teardownSocket()
    })
    s.on('session:ended', ({ reason }) => {
      endedReason.value = reason
      status.value = 'ended'
      if (code.value && role.value) useSessionsStore().remove(code.value, role.value)
      teardownSocket()
    })
  }

  function resetState(): void {
    publicState.value = null
    privateState.value = null
    spectatorState.value = null
    lastReveal.value = null
    events.value = []
    clockSamples.value = []
    clockSynced.value = false
    clockOffset.value = 0
    clockRtt.value = null
    hasSynced.value = false
    endedReason.value = null
  }

  /** Connects (or reconnects) to a room with a stored session token. */
  function connect(roomCode: string, token: string, asRole: SessionRole, id: string | null = null): void {
    const normalized = roomCode.toUpperCase()
    const sameRoom = code.value === normalized && role.value === asRole
    teardownSocket()
    fixtureMode.value = false
    if (!sameRoom) resetState()
    endedReason.value = null
    code.value = normalized
    role.value = asRole
    participantId.value = id
    status.value = 'connecting'
    retryAttempt = 0
    socket = socketFactory(token)
    bindSocket(socket)
    socket.connect()
  }

  /** Closes the connection (e.g. leaving the room screen). Snapshots are kept until reset. */
  function disconnect(): void {
    teardownSocket()
    if (status.value === 'connected' || status.value === 'connecting' || status.value === 'reconnecting') {
      status.value = 'idle'
    }
  }

  function reset(): void {
    teardownSocket()
    resetState()
    fixtureMode.value = false
    code.value = null
    role.value = null
    participantId.value = null
    status.value = 'idle'
  }

  /** Reconnect immediately (e.g. page became visible again or "Play here" after replacement). */
  function reconnectNow(): void {
    if (socket && !socket.connected) {
      if (retryTimer) clearTimeout(retryTimer)
      retryTimer = null
      socket.connect()
      return
    }
    if (!socket && code.value && role.value && status.value === 'replaced') {
      const session = useSessionsStore().get(code.value, role.value)
      if (session) connect(code.value, session.token, role.value, session.participantId)
    }
  }

  function setSocketFactory(factory: SocketFactory): void {
    socketFactory = factory
  }

  /** Dev gallery / tests: render from fixture snapshots without a server. */
  function loadFixture(fixture: {
    public: PublicRoomState
    private: PrivatePlayerState | null
    spectator?: SpectatorState | null
    role: SessionRole
    lastReveal?: { roundNumber: number; reveal: RevealInfo } | null
  }): void {
    teardownSocket()
    resetState()
    fixtureMode.value = true
    code.value = fixture.public.code
    role.value = fixture.role
    participantId.value = fixture.private?.playerId ?? fixture.spectator?.spectatorId ?? null
    publicState.value = fixture.public
    if (fixture.public.round?.reveal) lastReveal.value = { roundNumber: fixture.public.round.number, reveal: fixture.public.round.reveal }
    if (fixture.lastReveal) lastReveal.value = fixture.lastReveal
    privateState.value = fixture.private
    spectatorState.value = fixture.spectator ?? null
    clockOffset.value = fixture.public.serverNow - Date.now()
    hasSynced.value = true
    status.value = 'connected'
  }

  // ───────────────────────────── actions ─────────────────────────────
  const actions = {
    updateSettings: (patch: RoomSettingsPatch) => run('room:updateSettings', [patch]),
    updateLiveSettings: (patch: LiveSettingsPatch) => run('room:updateLiveSettings', [patch]),
    react: (emoji: ReactionEmoji) => run('reaction:send', [{ emoji }], { silent: true }),
    voteAnswer: (voteId: string, accept: boolean) => run('answer:vote', [{ voteId, accept }]),
    disputeAnswer: (attemptId: string, criterion: CriterionId) => run('answer:dispute', [{ attemptId, criterion }]),
    updateProfile: (profile: PlayerProfileInput) => run('room:updateProfile', [profile]),
    kick: (playerId: string) => run('room:kick', [{ playerId }]),
    transferHost: (playerId: string) => run('room:transferHost', [{ playerId }]),
    setPlaybackController: (id: string) => run('room:setPlaybackController', [{ participantId: id }]),
    leave: () => run('room:leave', [], { silent: ['NOT_CONNECTED'] }),
    startGame: () => run('game:start', []),
    pause: () => run('game:pause', []),
    resume: () => run('game:resume', []),
    skipRound: () => run('game:skipRound', []),
    endGame: () => run('game:end', []),
    playAgain: () => run('game:playAgain', []),
    returnToLobby: () => run('game:returnToLobby', []),
    refreshSuggestions: () => run('dj:refreshSuggestions', []),
    search: (query: string): Promise<ActionResult<{ results: TrackCandidate[] }>> =>
      run('dj:search', [{ query }], { silent: ['RATE_LIMITED'] }),
    selectCandidate: (candidateId: string) => run('dj:selectTrack', [{ candidateId }]),
    selectCustom: (custom: CustomTrackInput) => run('dj:selectTrack', [{ custom }]),
    selectQueued: async (queuedTrackId: string) => {
      const res = await run('dj:selectTrack', [{ queuedTrackId }])
      void refreshQueue()
      return res
    },
    // ── "Minu järjekord" (D-024) ──
    queueSearch: (query: string) => run('queue:search', [{ query }], { silent: ['INVALID_PHASE'] }),
    queueAdd: async (candidateId: string) => {
      const res = await run('queue:add', [{ candidateId }])
      if (res.ok) myQueue.value = res.data.queue
      return res
    },
    queueRemove: async (trackId: string) => {
      const res = await run('queue:remove', [{ trackId }])
      if (res.ok) myQueue.value = res.data.queue
      return res
    },
    queueRefresh: () => refreshQueue(),
    review: (reviewId: string, accept: boolean) => run('dj:review', [{ reviewId, accept }], { silent: ['STALE', 'DUPLICATE'] }),
    async buzz(): Promise<ActionResult<{ accepted: boolean; winnerId: string | null }>> {
      const windowId = publicState.value?.round?.buzzer.windowId
      if (!windowId) return { ok: false, error: new AppError('BUZZER_CLOSED') }
      return run('buzz', [{ windowId, buzzId: randomId() }], {
        silent: ['BUZZER_LOCKED', 'BUZZER_CLOSED', 'DUPLICATE', 'STALE', 'NOT_ELIGIBLE'],
      })
    },
    async submitAnswer(answer: AnswerInput): Promise<ActionResult<void>> {
      const attemptId = privateState.value?.answer?.attemptId
      if (!attemptId) return { ok: false, error: new AppError('INVALID_PHASE') }
      return run('answer:submit', [{ attemptId, answer }], { silent: ['ALREADY_SUBMITTED'] })
    },
    reportPlayback: (report: PlaybackReport) => run('playback:report', [report], { silent: true }),
  }

  return {
    // state
    code,
    role,
    participantId,
    status,
    endedReason,
    hasSynced,
    fixtureMode,
    publicState,
    privateState,
    spectatorState,
    lastReveal,
    clockOffset,
    clockRtt,
    clockSynced,
    clockSamples,
    events,
    reactions,
    myQueue,
    // derived
    phase,
    round,
    me,
    isHost,
    isDj,
    isSpectator,
    isPlaybackController,
    dj,
    host,
    // methods
    serverNow,
    toClientTime,
    applyPublic,
    applyPrivate,
    applySpectator,
    applySync,
    addClockSample,
    sampleClock,
    pushEvent,
    pushReaction,
    onGameEvent,
    onPlaybackCommand,
    emitWithAck,
    connect,
    disconnect,
    reset,
    reconnectNow,
    sync,
    setSocketFactory,
    loadFixture,
    actions,
  }
})
