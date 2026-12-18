/**
 * Executes `playback:command`s when THIS device is the playback controller.
 *
 * demo   – WebAudio synth (DemoSynth). Autoplay: if the AudioContext is suspended we report
 *          error 'autoplay_blocked' and show a big "Tap to enable sound" control; after the
 *          tap we report 'ready' for the pending prepare.
 * manual – the DJ plays the real song on the shared speaker. We show a cue card and big
 *          PLAY / PAUSE / RESUME / STOP prompts, and report on the human's behalf.
 */
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import type { ClientPlaybackSource, PlaybackCommand, PlaybackReport, PlaybackReportStatus } from '@firstbeat/shared'
import { DemoSynth, createAudioContext, playUnlockChime } from '@/playback/demoSynth'
import { planStart } from '@/playback/synthMath'
import { useRoomStore } from './room'

export type ManualPrompt = 'cue' | 'ready' | 'countdown' | 'play' | 'pause' | 'resume' | 'play_on' | 'stop' | null

/** A played-on song (reveal) runs at most this long past the clip, then fades by itself. */
const PLAY_ON_MAX_MS = 90_000
const FADE_OUT_SEC = 2

interface Prepared {
  commandId: string
  roundNumber: number
  source: ClientPlaybackSource
  clip: { startMs: number; durationMs: number }
}

const REPORT_RETRIES = 3

export const usePlaybackStore = defineStore('playback', () => {
  const room = useRoomStore()

  const prepared = shallowRef<Prepared | null>(null)
  const lastCommand = shallowRef<PlaybackCommand | null>(null)
  /** Client-clock ms at which the current play/resume should start (manual prompts, progress). */
  const startAtClient = ref<number | null>(null)
  const manualPrompt = ref<ManualPrompt>(null)
  const manualReadySent = ref(false)
  const audioUnlocked = ref(false)
  const needsUnlock = ref(false)
  const synthStatus = ref<'idle' | 'ready' | 'playing' | 'paused' | 'stopped' | 'error'>('idle')
  const reportFailed = ref(false)
  /** prepare commandId awaiting an audio unlock before we can report 'ready'. */
  let pendingReadyCommand: Prepared | null = null

  let ctx: AudioContext | null = null
  let synth: DemoSynth | null = null
  let startTimer: ReturnType<typeof setTimeout> | null = null
  let detach: (() => void) | null = null
  let gestureListenerBound = false

  const mode = computed<'demo' | 'manual' | null>(() => prepared.value?.source.kind ?? null)
  const manualCue = computed(() => (prepared.value?.source.kind === 'manual' ? prepared.value.source.cue : null))

  // ───────────────────────────── reporting ─────────────────────────────
  async function report(
    cmd: Pick<PlaybackCommand, 'commandId' | 'roundNumber'>,
    status: PlaybackReportStatus,
    extra: Pick<PlaybackReport, 'positionMs' | 'errorCode'> = {},
  ): Promise<boolean> {
    const payload: PlaybackReport = { commandId: cmd.commandId, roundNumber: cmd.roundNumber, status, ...extra }
    if (room.fixtureMode) return true
    for (let attempt = 0; attempt < REPORT_RETRIES; attempt++) {
      const res = await room.actions.reportPlayback(payload)
      if (res.ok) {
        reportFailed.value = false
        return true
      }
      // Server-side rejections (stale command, wrong phase) are final; only retry transport errors.
      if (res.error.code !== 'NOT_CONNECTED' && res.error.code !== 'TIMEOUT') return false
      reportFailed.value = true
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)))
    }
    return false
  }

  // ───────────────────────────── audio context ─────────────────────────────
  function ensureContext(): AudioContext | null {
    if (!ctx) ctx = createAudioContext()
    return ctx
  }

  /** Must be called from a user gesture (tap). Resumes the AudioContext and flushes a pending ready. */
  async function unlockAudio(withChime = true): Promise<boolean> {
    const c = ensureContext()
    if (!c) {
      synthStatus.value = 'error'
      return false
    }
    try {
      if (c.state !== 'running') await c.resume()
    } catch {
      // handled by the state check below
    }
    if (c.state !== 'running') return false
    audioUnlocked.value = true
    needsUnlock.value = false
    if (withChime) playUnlockChime(c)
    const pending = pendingReadyCommand
    pendingReadyCommand = null
    if (pending && prepared.value?.commandId === pending.commandId) {
      synthStatus.value = 'ready'
      void report(pending, 'ready')
    }
    return true
  }

  /** First user gesture anywhere on the page unlocks audio for a demo controller (best effort). */
  function onAnyGesture(): void {
    if (audioUnlocked.value) return
    const isDemoController =
      room.isPlaybackController && (room.publicState?.settings.playbackMode === 'demo' || mode.value === 'demo')
    if (isDemoController) void unlockAudio(false)
  }

  // ───────────────────────────── commands ─────────────────────────────
  function clearStartTimer(): void {
    if (startTimer) clearTimeout(startTimer)
    startTimer = null
  }

  function disposeSynth(): void {
    synth?.dispose()
    synth = null
  }

  function handlePrepare(cmd: Extract<PlaybackCommand, { action: 'prepare' }>): void {
    clearStartTimer()
    disposeSynth()
    const p: Prepared = { commandId: cmd.commandId, roundNumber: cmd.roundNumber, source: cmd.source, clip: cmd.clip }
    prepared.value = p
    startAtClient.value = null
    manualReadySent.value = false
    if (cmd.source.kind === 'manual') {
      manualPrompt.value = 'cue'
      return
    }
    manualPrompt.value = null
    const c = ensureContext()
    if (!c) {
      synthStatus.value = 'error'
      void report(cmd, 'error', { errorCode: 'audio_context_failed' })
      return
    }
    synth = new DemoSynth(c, cmd.source.spec, cmd.clip.durationMs)
    if (c.state !== 'running') {
      needsUnlock.value = true
      pendingReadyCommand = p
      synthStatus.value = 'error'
      void report(cmd, 'error', { errorCode: 'autoplay_blocked' })
      return
    }
    audioUnlocked.value = true
    synthStatus.value = 'ready'
    void report(cmd, 'ready')
  }

  function handlePlay(cmd: Extract<PlaybackCommand, { action: 'play' | 'resume' }>): void {
    clearStartTimer()
    const clientStart = room.toClientTime(cmd.atServerTime)
    startAtClient.value = clientStart - cmd.fromClipMs
    const delay = Math.max(0, clientStart - Date.now())

    if (prepared.value?.source.kind === 'manual') {
      manualPrompt.value = 'countdown'
      startTimer = setTimeout(() => {
        manualPrompt.value = cmd.action === 'resume' ? 'resume' : 'play'
        void report(cmd, 'playing', { positionMs: cmd.fromClipMs })
      }, delay)
      return
    }

    const c = ctx
    if (!synth || !c) {
      void report(cmd, 'error', { errorCode: 'not_prepared' })
      return
    }
    if (c.state !== 'running') {
      needsUnlock.value = true
      synthStatus.value = 'error'
      void report(cmd, 'error', { errorCode: 'autoplay_blocked' })
      return
    }
    const plan = planStart({
      atServerTime: cmd.atServerTime,
      clockOffsetMs: room.clockOffset,
      clientNowMs: Date.now(),
      contextNowSec: c.currentTime,
      fromClipMs: cmd.fromClipMs,
    })
    synth.start(plan)
    const startDelayMs = Math.max(0, (plan.contextStartTime - c.currentTime) * 1000)
    startTimer = setTimeout(() => {
      synthStatus.value = 'playing'
      void report(cmd, 'playing', { positionMs: Math.round(plan.clipStartSec * 1000) })
    }, startDelayMs)
  }

  /** Reveal: keep the music going past the clip (D-024). */
  function handlePlayOn(cmd: Extract<PlaybackCommand, { action: 'play_on' }>): void {
    clearStartTimer()
    if (prepared.value?.source.kind === 'manual') {
      manualPrompt.value = 'play_on'
      void report(cmd, 'playing', { positionMs: cmd.fromClipMs })
      return
    }
    const c = ctx
    if (!synth || !c || c.state !== 'running') return // nothing to continue (no error: the reveal goes on)
    if (synth.state === 'playing' || synth.state === 'scheduled') {
      // Still inside the clip: extend the running schedule from the current position.
      const plan = planStart({
        atServerTime: Date.now() + room.clockOffset,
        clockOffsetMs: room.clockOffset,
        clientNowMs: Date.now(),
        contextNowSec: c.currentTime,
        fromClipMs: synth.position(),
      })
      synth.start(plan, prepared.value!.clip.durationMs + PLAY_ON_MAX_MS)
    } else {
      const plan = planStart({
        atServerTime: cmd.atServerTime,
        clockOffsetMs: room.clockOffset,
        clientNowMs: Date.now(),
        contextNowSec: c.currentTime,
        fromClipMs: cmd.fromClipMs,
      })
      synth.start(plan, cmd.fromClipMs + PLAY_ON_MAX_MS)
    }
    synthStatus.value = 'playing'
    void report(cmd, 'playing', { positionMs: cmd.fromClipMs })
  }

  function handlePause(cmd: Extract<PlaybackCommand, { action: 'pause' | 'stop' }>): void {
    clearStartTimer()
    if (prepared.value?.source.kind === 'manual') {
      manualPrompt.value = 'pause'
      void report(cmd, 'paused')
      return
    }
    const positionMs = synth ? synth.pause() : undefined
    synthStatus.value = 'paused'
    void report(cmd, 'paused', positionMs == null ? {} : { positionMs })
  }

  function handleStop(cmd: Extract<PlaybackCommand, { action: 'pause' | 'stop' }>): void {
    clearStartTimer()
    startAtClient.value = null
    if (prepared.value?.source.kind === 'manual') {
      manualPrompt.value = 'stop'
      void report(cmd, 'stopped')
      return
    }
    if (cmd.action === 'stop' && cmd.fadeOut) synth?.fadeOut(FADE_OUT_SEC)
    else synth?.stop()
    synthStatus.value = 'stopped'
    void report(cmd, 'stopped')
  }

  function handle(cmd: PlaybackCommand): void {
    lastCommand.value = cmd
    switch (cmd.action) {
      case 'prepare':
        handlePrepare(cmd)
        break
      case 'play':
      case 'resume':
        handlePlay(cmd)
        break
      case 'play_on':
        handlePlayOn(cmd)
        break
      case 'pause':
        handlePause(cmd)
        break
      case 'stop':
        handleStop(cmd)
        break
    }
  }

  /** Manual mode: the DJ confirms the song is cued on the speaker. */
  async function confirmManualReady(): Promise<boolean> {
    const p = prepared.value
    if (!p || p.source.kind !== 'manual') return false
    const ok = await report(p, 'ready')
    if (ok) {
      manualReadySent.value = true
      manualPrompt.value = 'ready'
    }
    return ok
  }

  /** Subscribe to the room's playback commands (idempotent). */
  function attach(): void {
    if (!detach) detach = room.onPlaybackCommand(handle)
    if (!gestureListenerBound && typeof document !== 'undefined') {
      document.addEventListener('pointerdown', onAnyGesture, { passive: true })
      document.addEventListener('keydown', onAnyGesture)
      gestureListenerBound = true
    }
  }

  function reset(): void {
    clearStartTimer()
    disposeSynth()
    prepared.value = null
    lastCommand.value = null
    startAtClient.value = null
    manualPrompt.value = null
    manualReadySent.value = false
    needsUnlock.value = false
    pendingReadyCommand = null
    synthStatus.value = 'idle'
    reportFailed.value = false
  }

  /** Dev gallery: show a manual cue / prompt without a server. */
  function loadFixture(p: Prepared | null, prompt: ManualPrompt): void {
    reset()
    prepared.value = p
    manualPrompt.value = prompt
  }

  return {
    prepared,
    lastCommand,
    startAtClient,
    manualPrompt,
    manualReadySent,
    manualCue,
    audioUnlocked,
    needsUnlock,
    synthStatus,
    reportFailed,
    mode,
    handle,
    unlockAudio,
    confirmManualReady,
    attach,
    reset,
    loadFixture,
  }
})
