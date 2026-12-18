import type { Logger } from 'pino'
import type { PlaybackRequest } from '@firstbeat/game-engine'
import type { PlaybackObservation, ServerPlaybackSession } from '@firstbeat/music-provider'
import type { ClientPlaybackSource, PlaybackCommand, PlaybackMode } from '@firstbeat/shared'
import type { ProviderRegistry } from '../providers/provider-registry'

export type PlaybackTarget = { kind: 'participant'; id: string } | { kind: 'server' }

/** What the coordinator needs from its room. */
export interface PlaybackCoordinatorHost {
  readonly roomId: string
  playbackMode(): PlaybackMode
  currentDjId(): string | null
  /** Current game number (demo specs are fresh per game and round). */
  currentGameNumber(): number
  /** Emits a command to one participant's live connection. Returns false if not connected. */
  sendCommand(participantId: string, command: PlaybackCommand): boolean
  /** Forwards an observation from a server-driven provider to the engine (from = 'server'). */
  reportFromServer(observation: PlaybackObservation): void
}

interface Pending {
  roundNumber: number
  /** Last prepare command (re-sent if the controller reconnects before playback stops). */
  prepare: PlaybackCommand | null
}

/**
 * Routes engine PlaybackRequests to the right provider:
 *  - demo    → ClientPlaybackAdapter builds an opaque synth spec from fresh randomness (never from the
 *              track) → `playback:command` to the controller. The spec is cached per (game, round,
 *              track) so a re-sent prepare (e.g. after a reconnect) plays the same music, while the
 *              same song in another round, game or room sounds different (no fingerprinting).
 *              The controller only learns the clip length: `startMs` is always 0.
 *  - manual  → cue (title/artist/start) → `playback:command` ONLY to the round's DJ
 *  - server  → ServerPlaybackSession (Spotify Connect; only when gameplay is enabled)
 */
export class PlaybackCoordinator {
  private readonly pending = new Map<string, Pending>()
  private readonly connecting = new Map<string, number>()
  private sendSeq = 0
  /** Demo source of the current (game, round, track); only one is ever needed at a time. */
  private demoSource: { key: string; source: ClientPlaybackSource } | null = null
  private serverSession: ServerPlaybackSession | null = null
  private disposed = false

  constructor(
    private readonly host: PlaybackCoordinatorHost,
    private readonly providers: ProviderRegistry,
    private readonly logger: Logger,
  ) {}

  handle(target: PlaybackTarget, request: PlaybackRequest): void {
    if (this.disposed) return
    if (target.kind === 'server') {
      this.handleServer(request)
      return
    }
    const command = this.toClientCommand(target.id, request)
    if (!command) return
    if (command.action === 'prepare') {
      this.pending.set(target.id, { roundNumber: command.roundNumber, prepare: command })
    } else if (command.action === 'stop') {
      this.pending.delete(target.id)
    }
    this.send(target.id, command)
  }

  /** Call before the engine learns that a participant (re)connected. */
  beginConnect(participantId: string): void {
    this.connecting.set(participantId, this.sendSeq)
  }

  /**
   * Call after the connection was announced to the engine. If the engine did not issue a fresh
   * command to this participant, re-send the outstanding prepare so the device can report ready.
   */
  finishConnect(participantId: string, currentRound: number | null): void {
    const seqAtStart = this.connecting.get(participantId)
    this.connecting.delete(participantId)
    if (seqAtStart === undefined || seqAtStart !== this.sendSeq) return
    const pending = this.pending.get(participantId)
    if (!pending?.prepare || pending.roundNumber !== currentRound) return
    this.send(participantId, pending.prepare)
  }

  forgetParticipant(participantId: string): void {
    this.pending.delete(participantId)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.pending.clear()
    this.demoSource = null
    const session = this.serverSession
    this.serverSession = null
    if (session) {
      await session.dispose().catch((err: unknown) => this.logger.warn({ err }, 'playback session dispose failed'))
    }
  }

  private send(participantId: string, command: PlaybackCommand): void {
    this.sendSeq++
    const delivered = this.host.sendCommand(participantId, command)
    if (!delivered) {
      this.logger.debug({ participantId, action: command.action }, 'playback target not connected')
    }
  }

  private toClientCommand(targetId: string, request: PlaybackRequest): PlaybackCommand | null {
    const base = { commandId: request.commandId, roundNumber: request.roundNumber }
    switch (request.action) {
      case 'prepare': {
        const mode = this.host.playbackMode()
        const clip = { startMs: request.clip.startMs, durationMs: request.clip.durationMs }
        if (mode === 'manual') {
          // Cue instructions reveal the track: they may only ever go to the DJ.
          if (targetId !== this.host.currentDjId()) {
            this.logger.error({ roomId: this.host.roomId }, 'refusing manual cue for a non-DJ target')
            return null
          }
          return { ...base, action: 'prepare', source: this.providers.manualAdapter.buildSource(request.track, request.clip), clip }
        }
        if (mode === 'demo') {
          // The synth needs no offset into the recording; the real start would leak track info.
          return { ...base, action: 'prepare', source: this.demoSourceFor(request), clip: { startMs: 0, durationMs: clip.durationMs } }
        }
        this.logger.error({ roomId: this.host.roomId, mode }, 'client prepare requested for a server-driven mode')
        return null
      }
      case 'play':
      case 'resume':
        return { ...base, action: request.action, atServerTime: request.atServerTime, fromClipMs: request.fromClipMs }
      case 'play_on':
        return { ...base, action: 'play_on', atServerTime: request.atServerTime, fromClipMs: request.fromClipMs }
      case 'pause':
        return { ...base, action: 'pause' }
      case 'stop':
        return { ...base, action: 'stop', ...(request.fadeOut ? { fadeOut: true } : {}) }
    }
  }

  private demoSourceFor(request: Extract<PlaybackRequest, { action: 'prepare' }>): ClientPlaybackSource {
    // Server-side cache key only; the track id never leaves the server.
    const key = JSON.stringify([this.host.currentGameNumber(), request.roundNumber, request.track.id])
    if (this.demoSource?.key !== key) {
      this.demoSource = { key, source: this.providers.demoAdapter.buildSource(request.track, request.clip) }
    }
    return this.demoSource.source
  }

  private handleServer(request: PlaybackRequest): void {
    const session = this.ensureServerSession()
    if (!session) {
      this.host.reportFromServer({
        commandId: request.commandId,
        roundNumber: request.roundNumber,
        status: 'error',
        errorCode: 'provider_unavailable',
      })
      return
    }
    let op: Promise<void>
    switch (request.action) {
      case 'prepare':
        op = session.prepare(request.commandId, request.roundNumber, request.track, request.clip)
        break
      case 'play':
      case 'resume':
        op = session.play(request.commandId, request.roundNumber, request.atServerTime, request.fromClipMs)
        break
      case 'play_on':
        // Optional for providers: without it the song simply stops at the reveal as before.
        op = session.playOn
          ? session.playOn(request.commandId, request.roundNumber, request.atServerTime, request.fromClipMs)
          : session.stop(request.commandId, request.roundNumber)
        break
      case 'pause':
        op = session.pause(request.commandId, request.roundNumber)
        break
      case 'stop':
        op = session.stop(request.commandId, request.roundNumber, request.fadeOut ? { fadeOut: true } : undefined)
        break
    }
    op.catch((err: unknown) => {
      this.logger.warn({ err, roomId: this.host.roomId, action: request.action }, 'server playback failed')
      if (this.disposed) return
      this.host.reportFromServer({
        commandId: request.commandId,
        roundNumber: request.roundNumber,
        status: 'error',
        errorCode: 'provider_error',
      })
    })
  }

  private ensureServerSession(): ServerPlaybackSession | null {
    if (this.serverSession) return this.serverSession
    if (!this.providers.spotify.gameplayEnabled) return null
    const provider = this.providers.spotify.playbackProviderForRoom(this.host.roomId)
    if (!provider) return null
    this.serverSession = provider.createSession({
      roomId: this.host.roomId,
      report: (observation) => {
        if (!this.disposed) this.host.reportFromServer(observation)
      },
    })
    return this.serverSession
  }
}
