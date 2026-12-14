<script setup lang="ts">
import { nextTick, useId, useTemplateRef, watch } from 'vue'
import { useConfirm } from '@/composables/useConfirm'
import AppButton from './AppButton.vue'

const { current } = useConfirm()
const id = useId()
const cancelBtn = useTemplateRef<HTMLDivElement>('actions')

watch(current, async (req) => {
  if (!req) return
  await nextTick()
  cancelBtn.value?.querySelector<HTMLButtonElement>('button')?.focus()
})

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') current.value?.resolve(false)
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fb-fade">
      <div v-if="current" class="fb-confirm" @keydown="onKey" @click.self="current.resolve(false)">
        <div
          class="fb-confirm__card"
          role="alertdialog"
          aria-modal="true"
          :aria-labelledby="`${id}-t`"
          :aria-describedby="current.body ? `${id}-b` : undefined"
        >
          <h2 :id="`${id}-t`" class="fb-confirm__title">{{ current.title }}</h2>
          <p v-if="current.body" :id="`${id}-b`" class="fb-confirm__body">{{ current.body }}</p>
          <div ref="actions" class="fb-confirm__actions">
            <AppButton variant="secondary" block @click="current.resolve(false)">{{ current.cancelLabel }}</AppButton>
            <AppButton :variant="current.danger ? 'danger' : 'primary'" block @click="current.resolve(true)">
              {{ current.confirmLabel }}
            </AppButton>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.fb-confirm {
  position: fixed;
  inset: 0;
  z-index: 1400;
  display: grid;
  place-items: center;
  padding: 20px;
  background: var(--fb-overlay);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}
.fb-confirm__card {
  width: min(400px, 100%);
  padding: 24px 20px 20px;
  border-radius: var(--fb-radius-lg);
  border: 1px solid var(--fb-border-strong);
  background: linear-gradient(180deg, #221a3d, #17112c);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  text-align: center;
}
.fb-confirm__title {
  font-size: 1.3rem;
}
.fb-confirm__body {
  margin-top: 10px;
  color: var(--fb-text-muted);
}
.fb-confirm__actions {
  display: flex;
  gap: 10px;
  margin-top: 22px;
}
</style>
