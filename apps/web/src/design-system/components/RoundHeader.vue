<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ProgressBar from './ProgressBar.vue'

const props = withDefaults(defineProps<{ round: number; total: number; size?: 'md' | 'lg' }>(), { size: 'md' })

const { t } = useI18n()
const label = computed(() => t('game.round', { n: props.round, total: props.total }))
</script>

<template>
  <div class="fb-round" :class="`fb-round--${size}`">
    <p class="fb-round__label fb-num">{{ label }}</p>
    <ProgressBar class="fb-round__bar" :value="total > 0 ? round / total : 0" :label="label" :height="size === 'lg' ? 8 : 6" />
  </div>
</template>

<style scoped>
.fb-round {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
}
.fb-round__label {
  font-family: var(--fb-font-body);
  font-weight: 500;
  font-size: 1.02rem;
}
.fb-round--lg .fb-round__label {
  font-size: 1.6rem;
  font-family: var(--fb-font-display);
  font-weight: 700;
}
.fb-round__bar {
  max-width: 100%;
}
</style>
