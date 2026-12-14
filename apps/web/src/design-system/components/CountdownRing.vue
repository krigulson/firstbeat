<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useCountdown } from '@/composables/useServerClock'

const props = withDefaults(
  defineProps<{
    /** Server-time deadline. */
    deadline: number | null
    /** Full duration for the ring fraction. */
    totalMs: number
    size?: number
    stroke?: number
    /** Turns red under this many seconds. */
    urgentAt?: number
  }>(),
  { size: 64, stroke: 5, urgentAt: 5 },
)

const { t } = useI18n()
const { seconds, fraction } = useCountdown(
  () => props.deadline,
  () => props.totalMs,
)
const r = computed(() => (props.size - props.stroke) / 2)
const circ = computed(() => 2 * Math.PI * r.value)
const urgent = computed(() => seconds.value <= props.urgentAt && seconds.value > 0)
</script>

<template>
  <div
    class="fb-ring"
    :class="{ 'is-urgent': urgent }"
    :style="{ width: `${size}px`, height: `${size}px` }"
    role="timer"
    :aria-label="t('game.timeLeft', { n: seconds })"
  >
    <svg :width="size" :height="size" :viewBox="`0 0 ${size} ${size}`" aria-hidden="true">
      <circle class="fb-ring__track" :cx="size / 2" :cy="size / 2" :r="r" :stroke-width="stroke" fill="none" />
      <circle
        class="fb-ring__arc"
        :cx="size / 2"
        :cy="size / 2"
        :r="r"
        :stroke-width="stroke"
        fill="none"
        stroke-linecap="round"
        :stroke-dasharray="circ"
        :stroke-dashoffset="circ * (1 - fraction)"
        :transform="`rotate(-90 ${size / 2} ${size / 2})`"
      />
    </svg>
    <span class="fb-ring__num fb-num" :style="{ fontSize: `${Math.round(size * 0.36)}px` }" aria-hidden="true">{{ seconds }}</span>
  </div>
</template>

<style scoped>
.fb-ring {
  position: relative;
  flex: none;
  display: inline-grid;
  place-items: center;
}
.fb-ring svg {
  position: absolute;
  inset: 0;
  overflow: visible;
  filter: drop-shadow(0 0 5px rgba(167, 123, 255, 0.55));
}
.fb-ring.is-urgent svg {
  filter: drop-shadow(0 0 5px rgba(255, 77, 106, 0.6));
}
.fb-ring__track {
  stroke: rgba(167, 139, 250, 0.18);
}
.fb-ring__arc {
  stroke: #a77bff;
  transition:
    stroke-dashoffset 0.12s linear,
    stroke var(--fb-dur) ease;
}
.is-urgent .fb-ring__arc {
  stroke: var(--fb-red);
}
.fb-ring__num {
  position: relative;
  font-family: var(--fb-font-display);
  font-weight: 700;
}
.is-urgent .fb-ring__num {
  color: #ff8399;
}
</style>
