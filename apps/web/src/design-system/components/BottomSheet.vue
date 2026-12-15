<script setup lang="ts">
import { nextTick, onBeforeUnmount, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import IconButton from './IconButton.vue'

const open = defineModel<boolean>('open', { default: false })

withDefaults(defineProps<{ title: string; size?: 'auto' | 'tall' }>(), { size: 'auto' })

const { t } = useI18n()
const id = useId()
const panel = useTemplateRef<HTMLDivElement>('panel')
let lastFocused: HTMLElement | null = null

function close(): void {
  open.value = false
}

function onKey(e: KeyboardEvent): void {
  if (!open.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    close()
    return
  }
  if (e.key !== 'Tab' || !panel.value) return
  // Minimal focus trap
  const focusables = panel.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
  )
  if (focusables.length === 0) return
  const first = focusables[0]!
  const last = focusables[focusables.length - 1]!
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
}

watch(
  open,
  async (isOpen) => {
    if (typeof document === 'undefined') return
    if (isOpen) {
      lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
      document.addEventListener('keydown', onKey)
      await nextTick()
      panel.value?.focus()
    } else {
      document.removeEventListener('keydown', onKey)
      lastFocused?.focus?.()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (typeof document !== 'undefined') document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="fb-sheet">
      <div v-if="open" class="fb-sheet" @click.self="close">
        <div
          ref="panel"
          class="fb-sheet__panel"
          :class="`fb-sheet__panel--${size}`"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="`${id}-title`"
          tabindex="-1"
        >
          <div class="fb-sheet__grip" aria-hidden="true" />
          <header class="fb-sheet__head">
            <h2 :id="`${id}-title`" class="fb-sheet__title">{{ title }}</h2>
            <IconButton icon="x" :label="t('common.close')" @click="close" />
          </header>
          <div class="fb-sheet__body">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="fb-sheet__foot">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.fb-sheet {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: var(--fb-overlay);
  -webkit-backdrop-filter: blur(4px);
  backdrop-filter: blur(4px);
}
.fb-sheet__panel {
  width: 100%;
  max-width: 520px;
  max-height: calc(100vh - var(--fb-safe-top) - 24px);
  max-height: calc(100dvh - var(--fb-safe-top) - 24px);
  display: flex;
  flex-direction: column;
  border-radius: var(--fb-radius-lg) var(--fb-radius-lg) 0 0;
  border: 1px solid var(--fb-border-strong);
  border-bottom: 0;
  background: linear-gradient(180deg, #1f1838, #15102a);
  box-shadow: var(--fb-shadow-sheet);
  padding-bottom: var(--fb-safe-bottom);
}
.fb-sheet__panel--tall {
  height: calc(100vh - var(--fb-safe-top) - 24px);
  height: calc(100dvh - var(--fb-safe-top) - 24px);
}
.fb-sheet__panel:focus-visible {
  box-shadow: var(--fb-shadow-sheet);
}
.fb-sheet__grip {
  width: 40px;
  height: 4px;
  margin: 8px auto 0;
  border-radius: 999px;
  background: rgba(167, 139, 250, 0.35);
}
.fb-sheet__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 12px 6px 20px;
}
.fb-sheet__title {
  font-size: 1.25rem;
}
.fb-sheet__body {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px 20px 20px;
}
.fb-sheet__foot {
  padding: 12px 20px 16px;
  border-top: 1px solid var(--fb-border);
}
@media (min-width: 760px) {
  .fb-sheet {
    align-items: center;
  }
  .fb-sheet__panel {
    border-radius: var(--fb-radius-lg);
    border-bottom: 1px solid var(--fb-border-strong);
  }
}
.fb-sheet-enter-active,
.fb-sheet-leave-active {
  transition: opacity var(--fb-dur) var(--fb-ease-out);
}
.fb-sheet-enter-active .fb-sheet__panel,
.fb-sheet-leave-active .fb-sheet__panel {
  transition: transform var(--fb-dur-slow) var(--fb-ease-out);
}
.fb-sheet-enter-from,
.fb-sheet-leave-to {
  opacity: 0;
}
.fb-sheet-enter-from .fb-sheet__panel,
.fb-sheet-leave-to .fb-sheet__panel {
  transform: translateY(40px);
}
</style>
