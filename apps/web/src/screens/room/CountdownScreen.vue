<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCountdown } from '@/composables/useServerClock'
import { useRoomStore } from '@/stores/room'
import ManualPlaybackPanel from './ManualPlaybackPanel.vue'

const room = useRoomStore()
const { t } = useI18n()
const { seconds } = useCountdown(() => room.publicState?.deadline ?? null, undefined, 50)
const isManualDj = computed(() => room.publicState?.settings.playbackMode === 'manual' && room.isDj)
const label = computed(() => (seconds.value > 0 ? String(seconds.value) : t('game.countdownGo')))
</script>

<template>
  <section class="fb-count">
    <ManualPlaybackPanel v-if="isManualDj" />
    <div v-else class="fb-count__stage" role="timer" aria-live="assertive">
      <div class="fb-count__ring" aria-hidden="true" />
      <Transition name="fb-count" mode="out-in">
        <span :key="label" class="fb-count__num fb-num" :class="{ 'is-go': seconds <= 0 }">{{ label }}</span>
      </Transition>
      <p class="fb-count__hint">{{ t('game.listen') }}</p>
    </div>
  </section>
</template>

<style scoped>
.fb-count {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.fb-count__stage {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  min-height: 360px;
}
.fb-count__ring {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 280px;
  height: 280px;
  margin: -170px 0 0 -140px;
  border-radius: 50%;
  border: 2px solid rgba(255, 79, 219, 0.45);
  box-shadow:
    0 0 50px rgba(123, 92, 255, 0.45),
    inset 0 0 40px rgba(255, 79, 219, 0.25);
  animation: fb-count-ring 1s ease-out infinite;
}
.fb-count__num {
  position: relative;
  font-family: var(--fb-font-display);
  font-size: 9rem;
  font-weight: 700;
  line-height: 1;
  color: #fff;
  text-shadow:
    0 0 24px rgba(168, 85, 247, 0.85),
    0 0 60px rgba(255, 79, 219, 0.45);
}
.fb-count__num.is-go {
  font-size: 4.2rem;
  letter-spacing: 0.04em;
}
.fb-count__hint {
  position: relative;
  color: var(--fb-text-muted);
  font-size: 1.1rem;
}
.fb-count-enter-active {
  transition:
    transform 0.35s var(--fb-ease-spring),
    opacity 0.2s ease;
}
.fb-count-leave-active {
  transition:
    transform 0.2s ease-in,
    opacity 0.2s ease-in;
}
.fb-count-enter-from {
  transform: scale(1.8);
  opacity: 0;
}
.fb-count-leave-to {
  transform: scale(0.6);
  opacity: 0;
}
@keyframes fb-count-ring {
  from {
    transform: scale(0.85);
    opacity: 1;
  }
  to {
    transform: scale(1.15);
    opacity: 0;
  }
}
</style>
