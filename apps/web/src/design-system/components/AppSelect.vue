<script setup lang="ts" generic="T extends string">
import { useId } from 'vue'
import AppIcon from './AppIcon.vue'

const model = defineModel<T>({ required: true })

withDefaults(
  defineProps<{
    label: string
    hideLabel?: boolean
    options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>
    disabled?: boolean
  }>(),
  { hideLabel: true, disabled: false },
)

const id = useId()
</script>

<template>
  <div class="fb-select">
    <label :for="id" :class="hideLabel ? 'fb-sr-only' : 'fb-select__label'">{{ label }}</label>
    <div class="fb-select__box">
      <select :id="id" v-model="model" class="fb-select__native" :disabled="disabled">
        <option v-for="o in options" :key="o.value" :value="o.value" :disabled="o.disabled">{{ o.label }}</option>
      </select>
      <AppIcon class="fb-select__chev" name="chevron-down" :size="20" />
    </div>
  </div>
</template>

<style scoped>
.fb-select {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.fb-select__label {
  font-size: var(--fb-text-sm);
  font-weight: 600;
  color: var(--fb-text-muted);
}
.fb-select__box {
  position: relative;
}
.fb-select__native {
  width: 100%;
  min-height: 48px;
  padding: 0 44px 0 16px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: linear-gradient(180deg, rgba(46, 36, 80, 0.7), rgba(36, 28, 61, 0.7));
  color: var(--fb-text);
  font-size: 1rem;
  appearance: none;
  -webkit-appearance: none;
}
.fb-select__native:focus-visible {
  box-shadow: var(--fb-focus-ring);
}
.fb-select__native option {
  background: #1b1530;
  color: var(--fb-text);
}
.fb-select__chev {
  position: absolute;
  right: 14px;
  top: 50%;
  transform: translateY(-50%);
  pointer-events: none;
  color: var(--fb-text-muted);
}
</style>
