<script setup lang="ts">
/** Decorative faint equalizer along the bottom of game screens (not real audio data). */
withDefaults(defineProps<{ active?: boolean; count?: number; tone?: 'purple' | 'magenta' }>(), {
  active: true,
  count: 26,
  tone: 'purple',
})

/** Deterministic pseudo-random heights so the shape is stable across renders. */
function height(i: number): number {
  const x = Math.sin(i * 12.9898 + 4.1) * 43758.5453
  return 0.25 + (x - Math.floor(x)) * 0.75
}
</script>

<template>
  <div class="fb-eq" :class="[`fb-eq--${tone}`, { 'is-active': active }]" aria-hidden="true">
    <span
      v-for="i in count"
      :key="i"
      class="fb-eq__bar"
      :style="{ '--h': height(i), '--d': `${-((i * 0.137) % 1.2).toFixed(2)}s` }"
    />
  </div>
</template>

<style scoped>
.fb-eq {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 4px;
  height: 90px;
  width: 100%;
  -webkit-mask: linear-gradient(180deg, transparent, #000 45%);
  mask: linear-gradient(180deg, transparent, #000 45%);
  pointer-events: none;
}
.fb-eq__bar {
  flex: 1;
  max-width: 6px;
  height: calc(100% * var(--h));
  border-radius: 3px 3px 0 0;
  background: linear-gradient(180deg, rgba(167, 123, 255, 0.55), rgba(123, 92, 255, 0.08));
  transform-origin: bottom;
}
.fb-eq--magenta .fb-eq__bar {
  background: linear-gradient(180deg, rgba(255, 79, 219, 0.55), rgba(194, 28, 184, 0.08));
}
.is-active .fb-eq__bar {
  animation: fb-eq-bounce 1.1s ease-in-out infinite alternate;
  animation-delay: var(--d);
}
@keyframes fb-eq-bounce {
  from {
    transform: scaleY(0.35);
  }
  to {
    transform: scaleY(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-active .fb-eq__bar {
    animation: none;
  }
}
</style>
