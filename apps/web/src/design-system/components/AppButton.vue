<script setup lang="ts">
import { computed } from 'vue'
import type { IconName } from '../icons'
import AppIcon from './AppIcon.vue'

const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'success' | 'danger' | 'gold'
    size?: 'sm' | 'md' | 'lg' | 'xl'
    type?: 'button' | 'submit'
    block?: boolean
    loading?: boolean
    disabled?: boolean
    icon?: IconName
    iconRight?: IconName
    /** Optional accessible label override (e.g. when the visible text is a symbol). */
    ariaLabel?: string
  }>(),
  {
    variant: 'primary',
    size: 'md',
    type: 'button',
    block: false,
    loading: false,
    disabled: false,
    icon: undefined,
    iconRight: undefined,
    ariaLabel: undefined,
  },
)

defineEmits<{ click: [event: MouseEvent] }>()

const iconSize = computed(() => ({ sm: 16, md: 20, lg: 22, xl: 26 })[props.size])
</script>

<template>
  <button
    class="fb-btn"
    :class="[`fb-btn--${variant}`, `fb-btn--${size}`, { 'fb-btn--block': block, 'fb-btn--loading': loading }]"
    :type="type"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
    :aria-label="ariaLabel"
    @click="$emit('click', $event)"
  >
    <span v-if="loading" class="fb-btn__spinner" aria-hidden="true" />
    <AppIcon v-else-if="icon" :name="icon" :size="iconSize" />
    <span class="fb-btn__label"><slot /></span>
    <AppIcon v-if="iconRight && !loading" :name="iconRight" :size="iconSize" />
  </button>
</template>

<style scoped>
.fb-btn {
  --fb-btn-h: 52px;
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: var(--fb-btn-h);
  padding: 0 22px;
  border: 1px solid transparent;
  border-radius: var(--fb-radius-sm);
  font-family: var(--fb-font-display);
  font-weight: 700;
  font-size: 1.06rem;
  letter-spacing: 0.005em;
  line-height: 1.1;
  color: var(--fb-text);
  text-align: center;
  user-select: none;
  -webkit-user-select: none;
  touch-action: manipulation;
  transition:
    transform var(--fb-dur-fast) var(--fb-ease-out),
    box-shadow var(--fb-dur) var(--fb-ease-out),
    background-color var(--fb-dur) var(--fb-ease-out),
    opacity var(--fb-dur) var(--fb-ease-out),
    filter var(--fb-dur) var(--fb-ease-out);
}
.fb-btn:active:not(:disabled) {
  transform: scale(0.97);
}
.fb-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
  filter: saturate(0.6);
}
.fb-btn--block {
  display: flex;
  width: 100%;
}
.fb-btn--sm {
  --fb-btn-h: 44px;
  padding: 0 14px;
  font-size: 0.92rem;
  border-radius: 11px;
}
.fb-btn--lg {
  --fb-btn-h: 58px;
  font-size: 1.12rem;
  border-radius: 15px;
}
.fb-btn--xl {
  --fb-btn-h: 72px;
  font-size: 1.4rem;
  border-radius: 18px;
}

.fb-btn--primary {
  background: var(--fb-gradient-button);
  box-shadow:
    0 8px 24px rgba(123, 92, 255, 0.38),
    0 0 24px rgba(168, 85, 247, 0.3),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
}
.fb-btn--primary:hover:not(:disabled) {
  box-shadow:
    0 10px 30px rgba(123, 92, 255, 0.5),
    0 0 34px rgba(255, 79, 219, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.28);
}
.fb-btn--secondary {
  background: rgba(36, 28, 61, 0.7);
  border-color: var(--fb-border-strong);
}
.fb-btn--secondary:hover:not(:disabled) {
  background: var(--fb-surface-3);
}
.fb-btn--ghost {
  background: transparent;
  color: var(--fb-text-muted);
  font-family: var(--fb-font-body);
  font-weight: 600;
  font-size: 0.95rem;
}
.fb-btn--ghost:hover:not(:disabled) {
  color: var(--fb-text);
  background: rgba(167, 139, 250, 0.08);
}
.fb-btn--success {
  background: var(--fb-gradient-success);
  color: #fff;
  text-shadow: 0 1px 1px rgba(0, 60, 20, 0.45);
  box-shadow:
    0 8px 22px rgba(34, 197, 94, 0.32),
    inset 0 1px 0 rgba(255, 255, 255, 0.25);
}
.fb-btn--danger {
  background: var(--fb-gradient-danger);
  box-shadow:
    0 8px 22px rgba(255, 77, 106, 0.3),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
}
.fb-btn--gold {
  background: var(--fb-gradient-gold);
  color: #2a1a00;
  box-shadow: var(--fb-glow-gold);
}

.fb-btn__label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.fb-btn__spinner {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2.5px solid rgba(255, 255, 255, 0.35);
  border-top-color: #fff;
  animation: fb-spin 0.8s linear infinite;
}
</style>
