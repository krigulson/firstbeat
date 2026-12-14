<script setup lang="ts">
import type { IconName } from '../icons'
import AppIcon from './AppIcon.vue'

withDefaults(
  defineProps<{
    tone?: 'default' | 'accent' | 'success' | 'danger' | 'gold' | 'info' | 'muted'
    size?: 'sm' | 'md' | 'lg'
    icon?: IconName
  }>(),
  { tone: 'default', size: 'md', icon: undefined },
)
</script>

<template>
  <span class="fb-pill" :class="[`fb-pill--${tone}`, `fb-pill--${size}`]">
    <AppIcon v-if="icon" :name="icon" :size="size === 'lg' ? 18 : 14" />
    <slot />
  </span>
</template>

<style scoped>
.fb-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  border-radius: var(--fb-radius-pill);
  border: 1px solid var(--fb-border);
  background: rgba(46, 36, 80, 0.7);
  color: var(--fb-text);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fb-pill--sm {
  padding: 2px 8px;
  font-size: 0.72rem;
}
.fb-pill--md {
  padding: 5px 12px;
  font-size: 0.82rem;
}
.fb-pill--lg {
  padding: 8px 18px;
  font-size: 1rem;
}
.fb-pill--accent {
  background: rgba(123, 92, 255, 0.28);
  border-color: rgba(167, 139, 250, 0.5);
}
.fb-pill--success {
  background: rgba(34, 197, 94, 0.16);
  border-color: rgba(34, 197, 94, 0.45);
  color: #7ff0a8;
}
.fb-pill--danger {
  background: rgba(255, 77, 106, 0.16);
  border-color: rgba(255, 77, 106, 0.45);
  color: #ff9cae;
}
.fb-pill--gold {
  background: rgba(255, 176, 32, 0.14);
  border-color: rgba(255, 176, 32, 0.45);
  color: #ffd27a;
}
.fb-pill--info {
  background: rgba(0, 229, 255, 0.12);
  border-color: rgba(0, 229, 255, 0.4);
  color: #8ff3ff;
}
.fb-pill--muted {
  background: rgba(36, 28, 61, 0.6);
  color: var(--fb-text-muted);
}
</style>
