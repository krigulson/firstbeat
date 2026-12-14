<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import ProgressBar from '@/design-system/components/ProgressBar.vue'
import { useClipProgress } from '@/composables/useClipProgress'
import { formatClock } from '@/lib/format'

withDefaults(defineProps<{ size?: 'md' | 'lg' }>(), { size: 'md' })

const { t } = useI18n()
const { positionMs, durationMs, fraction } = useClipProgress()
</script>

<template>
  <div class="fb-clip" :class="`fb-clip--${size}`">
    <ProgressBar :value="fraction" :label="t('game.clipProgress')" :height="size === 'lg' ? 8 : 5" :smooth="false" />
    <p class="fb-clip__time fb-num">{{ formatClock(positionMs) }} / {{ formatClock(durationMs) }}</p>
  </div>
</template>

<style scoped>
.fb-clip {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
  max-width: 330px;
  margin: 0 auto;
}
.fb-clip--lg {
  max-width: 640px;
}
.fb-clip__time {
  font-size: 0.95rem;
  color: var(--fb-text);
  opacity: 0.85;
}
.fb-clip--lg .fb-clip__time {
  font-size: 1.4rem;
}
</style>
