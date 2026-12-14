<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { prefersReducedMotion } from '@/composables/useMotion'

const props = withDefaults(defineProps<{ value: number; duration?: number; suffix?: string; prefix?: string }>(), {
  duration: 700,
  suffix: '',
  prefix: '',
})

const shown = ref(props.value)
let raf = 0

function easeOut(t: number): number {
  return 1 - (1 - t) ** 3
}

watch(
  () => props.value,
  (to, from) => {
    cancelAnimationFrame(raf)
    if (prefersReducedMotion() || from === undefined || typeof requestAnimationFrame !== 'function') {
      shown.value = to
      return
    }
    const start = performance.now()
    const begin = shown.value
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / props.duration)
      shown.value = Math.round(begin + (to - begin) * easeOut(t))
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  },
)

onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <span class="fb-num" :aria-label="`${prefix}${value}${suffix}`">{{ prefix }}{{ shown }}{{ suffix }}</span>
</template>
