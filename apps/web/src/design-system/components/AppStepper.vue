<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from './AppIcon.vue'

const model = defineModel<number>({ required: true })

const props = withDefaults(
  defineProps<{
    label: string
    min: number
    max: number
    step?: number
    /** Formats the displayed value (e.g. "15 s"). */
    format?: (v: number) => string
    disabled?: boolean
  }>(),
  { step: 1, format: undefined, disabled: false },
)

const { t } = useI18n()
const display = computed(() => (props.format ? props.format(model.value) : String(model.value)))

function change(delta: number): void {
  const next = Math.min(props.max, Math.max(props.min, model.value + delta))
  model.value = next
}
</script>

<template>
  <div class="fb-stepper" role="group" :aria-label="label">
    <button
      type="button"
      class="fb-stepper__btn"
      :aria-label="t('settings.decrease', { label })"
      :disabled="disabled || model <= min"
      @click="change(-step)"
    >
      <AppIcon name="minus" :size="18" />
    </button>
    <output class="fb-stepper__value" aria-live="polite">{{ display }}</output>
    <button
      type="button"
      class="fb-stepper__btn"
      :aria-label="t('settings.increase', { label })"
      :disabled="disabled || model >= max"
      @click="change(step)"
    >
      <AppIcon name="plus" :size="18" />
    </button>
  </div>
</template>

<style scoped>
.fb-stepper {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(20, 15, 36, 0.7);
}
.fb-stepper__btn {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 9px;
  background: rgba(46, 36, 80, 0.8);
  color: var(--fb-text);
  touch-action: manipulation;
}
.fb-stepper__btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.fb-stepper__btn:hover:not(:disabled) {
  background: var(--fb-surface-3);
}
.fb-stepper__value {
  min-width: 56px;
  text-align: center;
  font-family: var(--fb-font-display);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
</style>
