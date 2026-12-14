<script setup lang="ts">
import { useId } from 'vue'

const model = defineModel<boolean>({ default: false })

withDefaults(defineProps<{ label: string; hint?: string; disabled?: boolean; hideLabel?: boolean }>(), {
  hint: undefined,
  disabled: false,
  hideLabel: false,
})

const id = useId()
</script>

<template>
  <div class="fb-toggle" :class="{ 'fb-toggle--disabled': disabled }">
    <div v-if="!hideLabel" class="fb-toggle__text">
      <span :id="`${id}-l`" class="fb-toggle__label">{{ label }}</span>
      <span v-if="hint" :id="`${id}-h`" class="fb-toggle__hint">{{ hint }}</span>
    </div>
    <button
      type="button"
      role="switch"
      class="fb-toggle__switch"
      :class="{ 'is-on': model }"
      :aria-checked="model"
      :aria-labelledby="hideLabel ? undefined : `${id}-l`"
      :aria-label="hideLabel ? label : undefined"
      :aria-describedby="hint && !hideLabel ? `${id}-h` : undefined"
      :disabled="disabled"
      @click="model = !model"
    >
      <span class="fb-toggle__thumb" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.fb-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: var(--fb-touch);
}
.fb-toggle--disabled {
  opacity: 0.5;
}
.fb-toggle__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.fb-toggle__label {
  font-weight: 500;
}
.fb-toggle__hint {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-toggle__switch {
  position: relative;
  flex: none;
  width: 52px;
  height: 32px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid var(--fb-border-strong);
  background: rgba(36, 28, 61, 0.9);
  transition:
    background-color var(--fb-dur) var(--fb-ease-out),
    box-shadow var(--fb-dur) var(--fb-ease-out);
}
/* 44px touch target around the 32px visual switch */
.fb-toggle__switch::before {
  content: '';
  position: absolute;
  inset: -7px -4px;
}
.fb-toggle__switch.is-on {
  background: linear-gradient(90deg, #7b5cff, #9b5cff);
  border-color: transparent;
  box-shadow: 0 0 16px rgba(123, 92, 255, 0.5);
}
.fb-toggle__thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
  transition: transform var(--fb-dur) var(--fb-ease-spring);
}
.is-on .fb-toggle__thumb {
  transform: translateX(20px);
}
</style>
