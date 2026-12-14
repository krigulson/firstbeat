<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useToastStore } from '@/stores/toasts'
import AppIcon from './AppIcon.vue'

const store = useToastStore()
const { toasts } = storeToRefs(store)
const { t } = useI18n()

const ICON = { info: 'info', success: 'check-circle', error: 'alert', warning: 'alert' } as const
</script>

<template>
  <div class="fb-toasts" role="status" aria-live="polite" aria-atomic="false">
    <TransitionGroup name="fb-toast">
      <div v-for="toast in toasts" :key="toast.id" class="fb-toast" :class="`fb-toast--${toast.kind}`">
        <AppIcon :name="ICON[toast.kind]" :size="20" />
        <span class="fb-toast__msg">{{ toast.message }}</span>
        <button type="button" class="fb-toast__close" :aria-label="t('common.close')" @click="store.dismiss(toast.id)">
          <AppIcon name="x" :size="16" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.fb-toasts {
  position: fixed;
  top: calc(var(--fb-safe-top) + 10px);
  left: 50%;
  z-index: 1500;
  transform: translateX(-50%);
  width: min(440px, calc(100vw - 24px));
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}
.fb-toast {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 8px 10px 14px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border-strong);
  background: rgba(27, 21, 48, 0.94);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  pointer-events: auto;
  font-size: 0.95rem;
}
.fb-toast--success {
  border-color: rgba(34, 197, 94, 0.5);
}
.fb-toast--success > svg:first-child {
  color: var(--fb-green);
}
.fb-toast--error {
  border-color: rgba(255, 77, 106, 0.55);
}
.fb-toast--error > svg:first-child {
  color: var(--fb-red);
}
.fb-toast--warning > svg:first-child {
  color: var(--fb-gold);
}
.fb-toast--info > svg:first-child {
  color: var(--fb-cyan);
}
.fb-toast__msg {
  flex: 1;
}
.fb-toast__close {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--fb-text-muted);
}
.fb-toast-enter-active,
.fb-toast-leave-active {
  transition:
    opacity var(--fb-dur) var(--fb-ease-out),
    transform var(--fb-dur) var(--fb-ease-out);
}
.fb-toast-enter-from,
.fb-toast-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
</style>
