<script setup lang="ts">
import { computed, onMounted, useId, useTemplateRef } from 'vue'
import type { IconName } from '../icons'
import AppIcon from './AppIcon.vue'

const model = defineModel<string>({ default: '' })

const props = withDefaults(
  defineProps<{
    label: string
    /** Visually hide the label (still announced). */
    hideLabel?: boolean
    /** 'field' = classic input; 'card' = icon + small label + large value (answer screen). */
    layout?: 'field' | 'card'
    placeholder?: string
    icon?: IconName
    type?: 'text' | 'search' | 'url' | 'tel'
    inputmode?: 'text' | 'numeric' | 'decimal' | 'search' | 'url' | 'tel'
    autocomplete?: string
    autocapitalize?: 'off' | 'none' | 'on' | 'sentences' | 'words' | 'characters'
    spellcheck?: boolean
    enterkeyhint?: 'enter' | 'done' | 'go' | 'next' | 'previous' | 'search' | 'send'
    maxlength?: number
    error?: string | null
    hint?: string | null
    disabled?: boolean
    autofocus?: boolean
    uppercase?: boolean
    mono?: boolean
  }>(),
  {
    hideLabel: false,
    layout: 'field',
    placeholder: undefined,
    icon: undefined,
    type: 'text',
    inputmode: undefined,
    autocomplete: 'off',
    autocapitalize: undefined,
    spellcheck: false,
    enterkeyhint: undefined,
    maxlength: undefined,
    error: null,
    hint: null,
    disabled: false,
    autofocus: false,
    uppercase: false,
    mono: false,
  },
)

defineEmits<{ enter: [] }>()

const id = useId()
const input = useTemplateRef<HTMLInputElement>('input')
const describedBy = computed(() => (props.error ? `${id}-err` : props.hint ? `${id}-hint` : undefined))

onMounted(() => {
  if (props.autofocus) input.value?.focus({ preventScroll: true })
})

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div class="fb-field" :class="[`fb-field--${layout}`, { 'fb-field--error': !!error, 'fb-field--disabled': disabled }]">
    <label v-if="layout === 'field'" :for="id" class="fb-field__label" :class="{ 'fb-sr-only': hideLabel }">{{ label }}</label>
    <div class="fb-field__box">
      <AppIcon v-if="icon" class="fb-field__icon" :name="icon" :size="layout === 'card' ? 24 : 20" />
      <div class="fb-field__stack">
        <label v-if="layout === 'card'" :for="id" class="fb-field__card-label">{{ label }}</label>
        <input
          :id="id"
          ref="input"
          v-model="model"
          class="fb-field__input"
          :class="{ 'fb-field__input--upper': uppercase, 'fb-field__input--mono': mono }"
          :type="type"
          :inputmode="inputmode"
          :placeholder="placeholder"
          :autocomplete="autocomplete"
          :autocapitalize="autocapitalize"
          autocorrect="off"
          :spellcheck="spellcheck"
          :enterkeyhint="enterkeyhint"
          :maxlength="maxlength"
          :disabled="disabled"
          :aria-invalid="error ? 'true' : undefined"
          :aria-describedby="describedBy"
          @keydown.enter="$emit('enter')"
        />
      </div>
      <slot name="trailing" />
    </div>
    <p v-if="error" :id="`${id}-err`" class="fb-field__error" role="alert">{{ error }}</p>
    <p v-else-if="hint" :id="`${id}-hint`" class="fb-field__hint">{{ hint }}</p>
  </div>
</template>

<style scoped>
.fb-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.fb-field__label {
  font-size: var(--fb-text-sm);
  font-weight: 600;
  color: var(--fb-text-muted);
}
.fb-field__box {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 0 16px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.55);
  transition:
    border-color var(--fb-dur) var(--fb-ease-out),
    box-shadow var(--fb-dur) var(--fb-ease-out),
    background-color var(--fb-dur) var(--fb-ease-out);
}
.fb-field__box:focus-within {
  border-color: rgba(167, 139, 250, 0.7);
  box-shadow: 0 0 0 3px rgba(123, 92, 255, 0.28);
  background: rgba(46, 36, 80, 0.65);
}
.fb-field--error .fb-field__box {
  border-color: rgba(255, 77, 106, 0.7);
}
.fb-field--disabled {
  opacity: 0.55;
}
.fb-field__icon {
  color: var(--fb-text-muted);
}
.fb-field__stack {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.fb-field__input {
  width: 100%;
  min-width: 0;
  min-height: 48px;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--fb-text);
  font-size: 1rem; /* ≥16px avoids iOS zoom on focus */
}
.fb-field__input::placeholder {
  color: var(--fb-text-faint);
  opacity: 1;
}
.fb-field__input:focus-visible {
  box-shadow: none;
}
.fb-field__input--upper {
  text-transform: uppercase;
}
.fb-field__input--upper::placeholder {
  text-transform: none;
}
.fb-field__input--mono {
  font-family: var(--fb-font-display);
  font-weight: 700;
  letter-spacing: 0.18em;
}
.fb-field__input--mono::placeholder {
  letter-spacing: normal;
  font-weight: 400;
  font-family: var(--fb-font-body);
}

/* Card layout (answer screen): icon + small label + large value */
.fb-field--card .fb-field__box {
  min-height: 76px;
  padding: 10px 16px;
  border-radius: var(--fb-radius-md);
  background: linear-gradient(180deg, rgba(46, 36, 80, 0.6), rgba(36, 28, 61, 0.55));
  gap: 16px;
}
.fb-field__card-label {
  font-size: 0.82rem;
  color: var(--fb-text-muted);
  line-height: 1.2;
}
.fb-field--card .fb-field__input {
  min-height: 34px;
  font-size: 1.15rem;
  font-weight: 500;
}

.fb-field__error {
  font-size: var(--fb-text-sm);
  color: #ff8399;
}
.fb-field__hint {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
</style>
