<script setup lang="ts">
import type { IconName } from '../icons'
import AppIcon from './AppIcon.vue'

withDefaults(
  defineProps<{
    icon: IconName
    label: string
    hint?: string
    /** Stack the control under the label (wide controls on phones). */
    stacked?: boolean
  }>(),
  { hint: undefined, stacked: false },
)
</script>

<template>
  <div class="fb-srow" :class="{ 'fb-srow--stacked': stacked }">
    <div class="fb-srow__head">
      <AppIcon class="fb-srow__icon" :name="icon" :size="22" />
      <div class="fb-srow__text">
        <span class="fb-srow__label">{{ label }}</span>
        <span v-if="hint" class="fb-srow__hint">{{ hint }}</span>
      </div>
    </div>
    <div class="fb-srow__control">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.fb-srow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 0;
  border-bottom: 1px solid rgba(167, 139, 250, 0.12);
}
.fb-srow:last-child {
  border-bottom: 0;
}
.fb-srow--stacked {
  flex-direction: column;
  align-items: stretch;
}
.fb-srow__head {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.fb-srow__icon {
  color: var(--fb-text);
  opacity: 0.9;
}
.fb-srow__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.fb-srow__label {
  font-weight: 500;
}
.fb-srow__hint {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-srow__control {
  flex: none;
  display: flex;
  justify-content: flex-end;
}
.fb-srow--stacked .fb-srow__control {
  justify-content: stretch;
}
.fb-srow--stacked .fb-srow__control > :deep(*) {
  flex: 1;
}
</style>
