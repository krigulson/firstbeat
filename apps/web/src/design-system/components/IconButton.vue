<script setup lang="ts">
import type { IconName } from '../icons'
import AppIcon from './AppIcon.vue'

withDefaults(
  defineProps<{
    icon: IconName
    /** Required accessible name (icon-only control). */
    label: string
    variant?: 'ghost' | 'surface' | 'primary'
    size?: number
    iconSize?: number
    disabled?: boolean
    badge?: string | number | null
  }>(),
  { variant: 'ghost', size: 44, iconSize: 22, disabled: false, badge: null },
)

defineEmits<{ click: [event: MouseEvent] }>()
</script>

<template>
  <button
    type="button"
    class="fb-icon-btn"
    :class="`fb-icon-btn--${variant}`"
    :style="{ width: `${size}px`, height: `${size}px` }"
    :aria-label="label"
    :title="label"
    :disabled="disabled"
    @click="$emit('click', $event)"
  >
    <AppIcon :name="icon" :size="iconSize" />
    <span v-if="badge != null" class="fb-icon-btn__badge" aria-hidden="true">{{ badge }}</span>
  </button>
</template>

<style scoped>
.fb-icon-btn {
  position: relative;
  flex: none;
  display: inline-grid;
  place-items: center;
  min-width: var(--fb-touch);
  min-height: var(--fb-touch);
  border-radius: var(--fb-radius-sm);
  border: 1px solid transparent;
  color: var(--fb-text);
  background: transparent;
  touch-action: manipulation;
  transition:
    background-color var(--fb-dur) var(--fb-ease-out),
    transform var(--fb-dur-fast) var(--fb-ease-out);
}
.fb-icon-btn:active:not(:disabled) {
  transform: scale(0.94);
}
.fb-icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.fb-icon-btn--ghost:hover:not(:disabled) {
  background: rgba(167, 139, 250, 0.1);
}
.fb-icon-btn--surface {
  background: rgba(36, 28, 61, 0.75);
  border-color: var(--fb-border);
}
.fb-icon-btn--surface:hover:not(:disabled) {
  background: var(--fb-surface-3);
}
.fb-icon-btn--primary {
  background: rgba(123, 92, 255, 0.35);
  border-color: rgba(167, 139, 250, 0.4);
  box-shadow: 0 0 18px rgba(123, 92, 255, 0.25);
}
.fb-icon-btn--primary:hover:not(:disabled) {
  background: rgba(123, 92, 255, 0.5);
}
.fb-icon-btn__badge {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--fb-magenta);
  color: #fff;
  font-size: 0.68rem;
  font-weight: 700;
  line-height: 18px;
}
</style>
