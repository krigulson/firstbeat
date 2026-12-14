<script setup lang="ts" generic="T extends string | number">
import { useTemplateRef } from 'vue'

const model = defineModel<T>({ required: true })

const props = defineProps<{
  label: string
  options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>
}>()

const root = useTemplateRef<HTMLDivElement>('root')

/** Arrow keys move the selection (radiogroup keyboard pattern). */
function onKey(e: KeyboardEvent): void {
  const enabled = props.options.filter((o) => !o.disabled)
  const idx = enabled.findIndex((o) => o.value === model.value)
  let next: number
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % enabled.length
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + enabled.length) % enabled.length
  else return
  e.preventDefault()
  const opt = enabled[next]
  if (!opt) return
  model.value = opt.value
  const buttons = root.value?.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([disabled])')
  buttons?.[next]?.focus()
}
</script>

<template>
  <div ref="root" class="fb-seg" role="radiogroup" :aria-label="label" @keydown="onKey">
    <button
      v-for="opt in options"
      :key="String(opt.value)"
      type="button"
      role="radio"
      class="fb-seg__opt"
      :class="{ 'is-active': opt.value === model }"
      :aria-checked="opt.value === model"
      :tabindex="opt.value === model ? 0 : -1"
      :disabled="opt.disabled"
      @click="model = opt.value"
    >
      {{ opt.label }}
    </button>
  </div>
</template>

<style scoped>
.fb-seg {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(20, 15, 36, 0.7);
}
.fb-seg__opt {
  flex: 1;
  min-height: 42px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: var(--fb-text);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition:
    background-color var(--fb-dur) var(--fb-ease-out),
    box-shadow var(--fb-dur) var(--fb-ease-out);
}
.fb-seg__opt:hover:not(.is-active):not(:disabled) {
  background: rgba(167, 139, 250, 0.08);
}
.fb-seg__opt.is-active {
  background: linear-gradient(180deg, #8a6bff, #7457f0);
  border-color: rgba(200, 180, 255, 0.5);
  box-shadow: 0 0 16px rgba(123, 92, 255, 0.45);
  font-weight: 700;
}
.fb-seg__opt:disabled {
  opacity: 0.4;
}
</style>
