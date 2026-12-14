<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 0–1 */
    value: number
    label: string
    height?: number
    tone?: 'brand' | 'cyan' | 'gold' | 'danger'
    /** Animate width changes (off for per-frame updates). */
    smooth?: boolean
  }>(),
  { height: 6, tone: 'brand', smooth: true },
)

const pct = computed(() => Math.round(Math.max(0, Math.min(1, props.value)) * 1000) / 10)
</script>

<template>
  <div
    class="fb-progress"
    :class="`fb-progress--${tone}`"
    role="progressbar"
    :aria-label="label"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="Math.round(pct)"
    :style="{ height: `${height}px` }"
  >
    <div class="fb-progress__fill" :class="{ 'fb-progress__fill--smooth': smooth }" :style="{ width: `${pct}%` }" />
  </div>
</template>

<style scoped>
.fb-progress {
  position: relative;
  width: 100%;
  border-radius: 999px;
  background: rgba(167, 139, 250, 0.16);
  overflow: hidden;
}
.fb-progress__fill {
  height: 100%;
  border-radius: inherit;
  background: var(--fb-gradient-progress);
  box-shadow: 0 0 12px rgba(200, 107, 255, 0.6);
}
.fb-progress__fill--smooth {
  transition: width var(--fb-dur-slow) var(--fb-ease-out);
}
.fb-progress--cyan .fb-progress__fill {
  background: linear-gradient(90deg, #00b8d4, #00e5ff);
  box-shadow: 0 0 12px rgba(0, 229, 255, 0.5);
}
.fb-progress--gold .fb-progress__fill {
  background: var(--fb-gradient-gold);
  box-shadow: 0 0 12px rgba(255, 176, 32, 0.5);
}
.fb-progress--danger .fb-progress__fill {
  background: var(--fb-gradient-danger);
}
</style>
