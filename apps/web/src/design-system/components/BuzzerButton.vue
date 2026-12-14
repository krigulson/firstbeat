<script setup lang="ts">
import { computed, ref } from 'vue'
import { HAPTICS, haptic } from '../effects'
import type { BuzzerState } from '../types'
import AppIcon from './AppIcon.vue'

const props = withDefaults(
  defineProps<{
    state: BuzzerState
    /** Main text inside the button (e.g. "Vajuta, et vastata!"). */
    label: string
    /** Accessible name; defaults to the label. */
    ariaLabel?: string
    size?: number
  }>(),
  { ariaLabel: undefined, size: 280 },
)

const emit = defineEmits<{ press: [] }>()

const ripples = ref<number[]>([])
let rippleSeq = 0
let pointerPressed = false

const interactive = computed(() => props.state === 'ready')
const icon = computed(() => (props.state === 'locked' ? 'lock' : props.state === 'won' ? 'check' : 'bolt'))

function fire(): void {
  if (!interactive.value) return
  haptic(HAPTICS.buzz)
  const id = rippleSeq++
  ripples.value = [...ripples.value, id]
  setTimeout(() => {
    ripples.value = ripples.value.filter((r) => r !== id)
  }, 650)
  emit('press')
}

/** pointerdown fires faster than click on touch devices — every millisecond counts. */
function onPointerDown(e: PointerEvent): void {
  if (e.button !== 0) return
  pointerPressed = true
  fire()
}

/** Keyboard activation (Enter/Space) arrives as a click with detail 0. */
function onClick(e: MouseEvent): void {
  if (pointerPressed) {
    pointerPressed = false
    return
  }
  if (e.detail === 0) fire()
}
</script>

<template>
  <div class="fb-buzzer" :class="`is-${state}`" :style="{ '--bz': `${size}px` }" data-testid="buzzer" :data-state="state">
    <span class="fb-buzzer__halo" aria-hidden="true" />
    <span class="fb-buzzer__ring" aria-hidden="true" />
    <button
      type="button"
      class="fb-buzzer__button"
      :aria-label="ariaLabel ?? label"
      :aria-disabled="!interactive"
      :tabindex="interactive ? 0 : -1"
      @pointerdown="onPointerDown"
      @click="onClick"
      @contextmenu.prevent
    >
      <span class="fb-buzzer__gloss" aria-hidden="true" />
      <span v-for="r in ripples" :key="r" class="fb-buzzer__ripple" aria-hidden="true" />
      <AppIcon class="fb-buzzer__icon" :name="icon" :size="Math.round(size * 0.2)" />
      <span class="fb-buzzer__label">{{ label }}</span>
    </button>
  </div>
</template>

<style scoped>
.fb-buzzer {
  position: relative;
  width: var(--bz);
  height: var(--bz);
  flex: none;
  display: grid;
  place-items: center;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}
.fb-buzzer__halo {
  position: absolute;
  inset: -14%;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 79, 219, 0.38) 0%, rgba(255, 79, 219, 0.12) 45%, transparent 70%);
  pointer-events: none;
}
.fb-buzzer__ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 2px solid rgba(255, 140, 236, 0.75);
  background: radial-gradient(circle, rgba(60, 10, 60, 0.6) 82%, rgba(255, 79, 219, 0.18) 100%);
  box-shadow:
    0 0 24px rgba(255, 79, 219, 0.55),
    inset 0 0 22px rgba(255, 79, 219, 0.35);
  pointer-events: none;
}
.fb-buzzer__button {
  position: relative;
  width: 86%;
  height: 86%;
  border-radius: 50%;
  border: 0;
  padding: 0 12%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: calc(var(--bz) * 0.03);
  color: #fff;
  background: radial-gradient(circle at 36% 26%, #ff9cec 0%, #ff4fdb 30%, #e02ccf 58%, #b0169f 82%, #8c0f80 100%);
  box-shadow:
    0 18px 48px rgba(255, 79, 219, 0.45),
    0 0 60px rgba(255, 79, 219, 0.35),
    inset 0 -14px 30px rgba(90, 0, 80, 0.55),
    inset 0 6px 18px rgba(255, 255, 255, 0.25);
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition:
    transform 0.12s var(--fb-ease-out),
    filter var(--fb-dur) var(--fb-ease-out),
    box-shadow var(--fb-dur) var(--fb-ease-out);
}
.fb-buzzer__button:focus-visible {
  box-shadow:
    0 0 0 4px rgba(0, 229, 255, 0.9),
    0 18px 48px rgba(255, 79, 219, 0.45);
}
.fb-buzzer__gloss {
  position: absolute;
  top: 6%;
  left: 18%;
  width: 64%;
  height: 34%;
  border-radius: 50%;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.35), rgba(255, 255, 255, 0));
  filter: blur(2px);
  pointer-events: none;
}
.fb-buzzer__icon {
  position: relative;
  filter: drop-shadow(0 2px 6px rgba(80, 0, 70, 0.5));
}
.fb-buzzer__label {
  position: relative;
  font-family: var(--fb-font-display);
  font-weight: 700;
  font-size: calc(var(--bz) * 0.095);
  line-height: 1.12;
  text-align: center;
  text-shadow: 0 2px 8px rgba(80, 0, 70, 0.55);
  max-width: 11ch;
}
.fb-buzzer__ripple {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 20%;
  height: 20%;
  margin: -10% 0 0 -10%;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.55);
  animation: fb-buzzer-ripple 0.6s var(--fb-ease-out) forwards;
  pointer-events: none;
}

/* ready: idle pulse */
.is-ready .fb-buzzer__button {
  cursor: pointer;
  animation: fb-buzzer-breathe 1.8s ease-in-out infinite;
}
.is-ready .fb-buzzer__halo {
  animation: fb-buzzer-halo 1.8s ease-in-out infinite;
}
.is-ready .fb-buzzer__button:active {
  transform: scale(0.95);
  animation: none;
}
/* pending: pressed, waiting for the server's arbitration */
.is-pending .fb-buzzer__button {
  transform: scale(0.95);
  filter: brightness(1.15);
}
.is-pending .fb-buzzer__ring {
  animation: fb-pulse-soft 0.6s ease-in-out infinite;
}
/* won */
.is-won .fb-buzzer__button {
  background: radial-gradient(circle at 36% 26%, #8ff7b5 0%, #2fd56b 38%, #17a34f 75%, #0f7a3a 100%);
  box-shadow:
    0 18px 48px rgba(34, 197, 94, 0.45),
    0 0 60px rgba(34, 197, 94, 0.4),
    inset 0 -14px 30px rgba(0, 60, 20, 0.5);
}
.is-won .fb-buzzer__ring {
  border-color: rgba(120, 240, 170, 0.8);
  box-shadow: 0 0 28px rgba(34, 197, 94, 0.6);
}
.is-won .fb-buzzer__halo {
  background: radial-gradient(circle, rgba(34, 197, 94, 0.35), transparent 70%);
}
/* locked: someone else buzzed */
.is-locked .fb-buzzer__button {
  cursor: not-allowed;
  background: radial-gradient(circle at 36% 26%, #7a6a9e 0%, #4f4170 45%, #362a52 100%);
  box-shadow:
    0 12px 30px rgba(0, 0, 0, 0.4),
    inset 0 -12px 24px rgba(0, 0, 0, 0.35);
}
.is-locked .fb-buzzer__ring {
  border-color: rgba(167, 139, 250, 0.35);
  box-shadow: none;
  background: none;
}
.is-locked .fb-buzzer__halo {
  opacity: 0;
}
/* disabled: not open / not eligible */
.is-disabled .fb-buzzer__button {
  cursor: not-allowed;
  filter: saturate(0.35) brightness(0.55);
  box-shadow: inset 0 -12px 24px rgba(0, 0, 0, 0.35);
}
.is-disabled .fb-buzzer__ring {
  opacity: 0.4;
  box-shadow: none;
}
.is-disabled .fb-buzzer__halo {
  opacity: 0.25;
}

@keyframes fb-buzzer-breathe {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.025);
  }
}
@keyframes fb-buzzer-halo {
  0%,
  100% {
    opacity: 0.7;
    transform: scale(0.97);
  }
  50% {
    opacity: 1;
    transform: scale(1.05);
  }
}
@keyframes fb-buzzer-ripple {
  to {
    transform: scale(7);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .is-ready .fb-buzzer__button,
  .is-ready .fb-buzzer__halo,
  .is-pending .fb-buzzer__ring {
    animation: none;
  }
  .fb-buzzer__ripple {
    display: none;
  }
}
</style>
