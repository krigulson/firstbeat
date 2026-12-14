<script setup lang="ts">
/**
 * DECORATIVE visualizer (concept board screen 3 / TV). It does NOT analyze audio —
 * it animates while `active` to signal "music is playing".
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(defineProps<{ size?: number; active?: boolean; showBeams?: boolean }>(), {
  size: 280,
  active: true,
  showBeams: true,
})

const { t } = useI18n()
const uid = useId()
const ringGrad = `fb-viz-ring-${uid}`
const RINGS = [62, 67.5, 73, 78.5, 84, 89.5, 95]
const BARS = [0.08, 0.26, 0.44, 0.7, 1, 0.66, 0.42, 0.24, 0.08]
const style = computed(() => ({ '--viz': `${props.size}px` }))
</script>

<template>
  <div
    class="fb-viz"
    :class="{ 'is-active': active, 'has-beams': showBeams }"
    :style="style"
    role="img"
    :aria-label="t('game.visualizerLabel')"
  >
    <div v-if="showBeams" class="fb-viz__beams" aria-hidden="true" />
    <div class="fb-viz__sweep" aria-hidden="true" />
    <svg class="fb-viz__rings" viewBox="0 0 200 200" aria-hidden="true">
      <defs>
        <linearGradient :id="ringGrad" x1="0" y1="0.3" x2="1" y2="0.7">
          <stop offset="0" stop-color="#00E5FF" stop-opacity="0.75" />
          <stop offset="0.5" stop-color="#A78BFA" stop-opacity="0.35" />
          <stop offset="1" stop-color="#FF4FDB" stop-opacity="0.75" />
        </linearGradient>
      </defs>
      <circle
        v-for="(r, i) in RINGS"
        :key="r"
        cx="100"
        cy="100"
        :r="r"
        fill="none"
        :stroke="`url(#${ringGrad})`"
        :stroke-width="i === RINGS.length - 1 ? 1.1 : 0.7"
        :opacity="0.45 + i * 0.06"
      />
    </svg>
    <div class="fb-viz__core" aria-hidden="true">
      <div class="fb-viz__bars">
        <span
          v-for="(h, i) in BARS"
          :key="i"
          class="fb-viz__bar"
          :class="{ 'is-dot': h < 0.1 }"
          :style="{ '--h': h, '--d': `${(i % 4) * -0.17 - (i > 4 ? 0.09 : 0)}s` }"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.fb-viz {
  position: relative;
  width: var(--viz);
  height: var(--viz);
  flex: none;
}
.fb-viz__beams {
  position: absolute;
  inset: -45%;
  background: conic-gradient(
    from 0deg,
    transparent 0deg 85deg,
    rgba(255, 79, 219, 0.28) 105deg,
    rgba(255, 79, 219, 0.06) 125deg,
    transparent 135deg 260deg,
    rgba(0, 229, 255, 0.28) 285deg,
    rgba(0, 229, 255, 0.06) 300deg,
    transparent 310deg
  );
  -webkit-mask: radial-gradient(closest-side, transparent 30%, #000 42%, transparent 100%);
  mask: radial-gradient(closest-side, transparent 30%, #000 42%, transparent 100%);
  filter: blur(10px);
  opacity: 0.9;
}
.fb-viz__sweep {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: conic-gradient(
    from 0deg,
    transparent 0deg 70deg,
    rgba(255, 79, 219, 0.95) 108deg,
    rgba(255, 79, 219, 0.15) 135deg,
    transparent 150deg 250deg,
    rgba(0, 229, 255, 0.95) 288deg,
    rgba(0, 229, 255, 0.15) 312deg,
    transparent 325deg
  );
  -webkit-mask: radial-gradient(closest-side, transparent 60%, #000 64%, #000 96%, transparent 100%);
  mask: radial-gradient(closest-side, transparent 60%, #000 64%, #000 96%, transparent 100%);
  filter: blur(5px);
  opacity: 0.85;
}
.is-active .fb-viz__sweep,
.is-active .fb-viz__beams {
  animation: fb-viz-rotate 9s linear infinite;
}
.fb-viz__rings {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.fb-viz__core {
  position: absolute;
  inset: 21%;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: radial-gradient(circle at 50% 40%, #1d1236 0%, #110b20 60%, #0c0817 100%);
  box-shadow:
    0 0 0 1.5px rgba(167, 139, 250, 0.35),
    0 0 40px rgba(123, 92, 255, 0.45),
    inset 0 0 34px rgba(123, 92, 255, 0.28);
}
.fb-viz__bars {
  display: flex;
  align-items: center;
  gap: calc(var(--viz) * 0.022);
  height: calc(var(--viz) * 0.3);
}
.fb-viz__bar {
  width: calc(var(--viz) * 0.02);
  min-width: 3px;
  height: calc(var(--viz) * 0.3 * var(--h));
  border-radius: 999px;
  background: linear-gradient(180deg, #ffffff, #e9dcff);
  box-shadow:
    0 0 8px rgba(200, 160, 255, 0.95),
    0 0 18px rgba(168, 85, 247, 0.7);
  transform-origin: center;
}
.fb-viz__bar.is-dot {
  height: calc(var(--viz) * 0.02);
  min-height: 3px;
}
.is-active .fb-viz__bar:not(.is-dot) {
  animation: fb-viz-bar 0.9s ease-in-out infinite alternate;
  animation-delay: var(--d);
}
.fb-viz:not(.is-active) {
  filter: saturate(0.7) brightness(0.85);
}

@keyframes fb-viz-rotate {
  to {
    transform: rotate(360deg);
  }
}
@keyframes fb-viz-bar {
  0% {
    transform: scaleY(0.45);
  }
  100% {
    transform: scaleY(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-active .fb-viz__sweep,
  .is-active .fb-viz__beams,
  .is-active .fb-viz__bar:not(.is-dot) {
    animation: none;
  }
}
</style>
