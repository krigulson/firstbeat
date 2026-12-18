<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import type { IconName } from '@/design-system/icons'
import { useServerNow } from '@/composables/useServerClock'
import { formatClock } from '@/lib/format'
import { usePlaybackStore } from '@/stores/playback'
import { useRoomStore } from '@/stores/room'

/**
 * Manual playback (the DJ plays the real song on the shared speaker). FIRSTBEAT only tells the DJ
 * where to cue and when to press play / pause; it never controls any music app.
 */
withDefaults(defineProps<{ compact?: boolean }>(), { compact: false })

type Prompt = 'cue' | 'ready' | 'countdown' | 'play' | 'pause' | 'resume' | 'play_on' | 'stop'

const room = useRoomStore()
const playback = usePlaybackStore()
const { t } = useI18n()
const now = useServerNow(100)
const sending = ref(false)

const cue = computed(() => {
  if (playback.manualCue) return { ...playback.manualCue }
  const dj = room.privateState?.dj
  if (dj?.selectedTrack) {
    return { title: dj.selectedTrack.title, artists: dj.selectedTrack.artists, startMs: dj.clip?.startMs ?? 0 }
  }
  return null
})
const clipSec = computed(() => Math.round((playback.prepared?.clip.durationMs ?? room.round?.clipDurationMs ?? 0) / 1000))

const prompt = computed<Prompt | null>(() => {
  switch (room.phase) {
    case 'PREPARING_PLAYBACK':
      return playback.manualReadySent ? 'ready' : 'cue'
    case 'COUNTDOWN':
      return playback.manualPrompt === 'play' ? 'play' : 'countdown'
    case 'LISTENING':
      return 'play'
    case 'BUZZ_LOCKED':
    case 'ANSWERING':
    case 'ANSWER_VALIDATION':
      return 'pause'
    case 'STEAL':
      return playback.manualPrompt === 'countdown' ? 'countdown' : 'resume'
    case 'TRACK_REVEAL':
    case 'ROUND_COMPLETE':
      // The song plays on during the reveal (D-024); stop only when the game says so.
      return playback.manualPrompt === 'play_on' ? 'play_on' : 'stop'
    default:
      return null
  }
})

/** Seconds until the scheduled PLAY moment (server-synced). */
const secondsToPlay = computed(() => {
  const deadline = room.phase === 'COUNTDOWN' ? room.publicState?.deadline : null
  if (deadline == null) return null
  return Math.max(0, Math.ceil((deadline - now.value) / 1000))
})

const BIG: Record<'play' | 'pause' | 'resume' | 'play_on' | 'stop', { icon: IconName; key: string; sub: string; tone: string }> = {
  play: { icon: 'play', key: 'manual.playNow', sub: 'manual.playing', tone: 'go' },
  resume: { icon: 'play', key: 'manual.resumeNow', sub: 'manual.playing', tone: 'go' },
  play_on: { icon: 'music', key: 'manual.playOnNow', sub: 'manual.playOn', tone: 'go' },
  pause: { icon: 'pause', key: 'manual.pauseNow', sub: 'manual.paused', tone: 'stop' },
  stop: { icon: 'stop', key: 'manual.stopNow', sub: 'manual.stopped', tone: 'end' },
}
const big = computed(() => {
  const p = prompt.value
  return p === 'play' || p === 'pause' || p === 'resume' || p === 'play_on' || p === 'stop' ? BIG[p] : null
})

async function ready(): Promise<void> {
  sending.value = true
  try {
    await playback.confirmManualReady()
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <section v-if="prompt" class="fb-manual" :class="{ 'fb-manual--compact': compact }" aria-live="assertive">
    <!-- Cue card -->
    <div v-if="prompt === 'cue' || prompt === 'ready'" class="fb-manual__cue">
      <p class="fb-eyebrow">{{ t('manual.cueTitle') }}</p>
      <template v-if="cue">
        <p class="fb-manual__title">{{ cue.title }}</p>
        <p class="fb-manual__artist">{{ cue.artists.join(', ') }}</p>
        <div class="fb-manual__chips">
          <AppPill tone="info" size="lg" icon="clock">{{ t('manual.cueAt', { time: formatClock(cue.startMs) }) }}</AppPill>
          <AppPill tone="muted">{{ t('manual.clipLength', { n: clipSec }) }}</AppPill>
        </div>
        <p v-if="!compact" class="fb-manual__body">{{ t('manual.cueBody', { time: formatClock(cue.startMs) }) }}</p>
      </template>
      <AppButton
        v-if="prompt === 'cue'"
        variant="success"
        size="lg"
        block
        icon="check"
        :loading="sending"
        :disabled="!playback.prepared"
        @click="ready"
      >
        {{ t('manual.ready') }}
      </AppButton>
      <p v-else class="fb-manual__ready" role="status">
        <AppIcon name="check-circle" :size="20" />
        {{ t('manual.readySent') }}
      </p>
      <p class="fb-manual__note">
        <AppIcon name="speaker" :size="14" />
        {{ t('manual.realAudio') }}
      </p>
    </div>

    <!-- Countdown to PLAY -->
    <div v-else-if="prompt === 'countdown'" class="fb-manual__count">
      <p class="fb-manual__count-label">{{ t('manual.getReady') }}</p>
      <p v-if="secondsToPlay != null" class="fb-manual__count-num fb-num">{{ secondsToPlay }}</p>
      <p class="fb-manual__count-next"><AppIcon name="play" :size="18" /> {{ t('manual.playNow') }}</p>
    </div>

    <!-- Huge action prompt -->
    <div v-else-if="big" class="fb-manual__big" :class="`is-${big.tone}`">
      <AppIcon :name="big.icon" :size="compact ? 26 : 64" />
      <p class="fb-manual__big-text">{{ t(big.key) }}</p>
      <p v-if="!compact" class="fb-manual__big-sub">{{ t(big.sub) }}</p>
    </div>

    <p v-if="playback.reportFailed" class="fb-manual__warn" role="alert">{{ t('manual.reportFailed') }}</p>
  </section>
</template>

<style scoped>
.fb-manual {
  width: 100%;
}
.fb-manual__cue {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 20px;
  border-radius: var(--fb-radius-lg);
  border: 1px solid rgba(0, 229, 255, 0.35);
  background: linear-gradient(180deg, rgba(8, 60, 80, 0.45), rgba(27, 21, 48, 0.85));
  box-shadow: 0 0 30px rgba(0, 229, 255, 0.12);
}
.fb-manual__title {
  font-family: var(--fb-font-display);
  font-size: 1.7rem;
  font-weight: 700;
  line-height: 1.15;
}
.fb-manual__artist {
  font-size: 1.1rem;
  color: var(--fb-text-muted);
}
.fb-manual__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 4px 0;
}
.fb-manual__body {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-manual__ready {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border-radius: var(--fb-radius-sm);
  background: rgba(34, 197, 94, 0.12);
  color: #7ff0a8;
  font-weight: 600;
}
.fb-manual__note {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.78rem;
  color: var(--fb-text-muted);
}
.fb-manual__count {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 24px;
  border-radius: var(--fb-radius-lg);
  border: 1px solid var(--fb-border-strong);
  background: rgba(27, 21, 48, 0.85);
  text-align: center;
}
.fb-manual__count-label {
  color: var(--fb-text-muted);
}
.fb-manual__count-num {
  font-family: var(--fb-font-display);
  font-size: 5rem;
  font-weight: 700;
  line-height: 1;
}
.fb-manual__count-next {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #7ff0a8;
  font-weight: 700;
}
.fb-manual__big {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 260px;
  padding: 26px;
  border-radius: var(--fb-radius-lg);
  text-align: center;
  color: #fff;
}
.fb-manual__big.is-go {
  background: radial-gradient(circle at 50% 22%, #2fcf6c, #128a3f 62%);
  box-shadow: 0 0 50px rgba(34, 197, 94, 0.5);
  animation: fb-manual-pulse 1s ease-in-out infinite;
}
.fb-manual__big.is-stop {
  background: radial-gradient(circle at 50% 30%, #ff7d93, #e23c59 70%);
  box-shadow: 0 0 50px rgba(255, 77, 106, 0.5);
  animation: fb-manual-pulse 0.8s ease-in-out infinite;
}
.fb-manual__big.is-end {
  background: linear-gradient(180deg, #3b2f5c, #2a2145);
  border: 1px solid var(--fb-border-strong);
}
.fb-manual__big-text {
  font-family: var(--fb-font-display);
  font-size: 2.6rem;
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1;
  text-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
}
.fb-manual__big-sub {
  font-weight: 600;
  opacity: 0.9;
}
.fb-manual__warn {
  margin-top: 8px;
  color: #ffd27a;
  font-size: var(--fb-text-sm);
}

/* compact banner (secondary phases) */
.fb-manual--compact .fb-manual__big {
  flex-direction: row;
  min-height: 0;
  padding: 12px 16px;
  border-radius: var(--fb-radius-md);
  animation: none;
}
.fb-manual--compact .fb-manual__big-text {
  font-size: 1.3rem;
}
.fb-manual--compact .fb-manual__cue {
  padding: 14px;
}
.fb-manual--compact .fb-manual__title {
  font-size: 1.2rem;
}

@keyframes fb-manual-pulse {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.02);
  }
}
@media (prefers-reduced-motion: reduce) {
  .fb-manual__big {
    animation: none !important;
  }
}
</style>
