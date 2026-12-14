<script setup lang="ts">
import { useId } from 'vue'

withDefaults(defineProps<{ size?: number; glow?: boolean; label?: string }>(), {
  size: 64,
  glow: true,
  label: undefined,
})

const uid = useId()
const gradId = `fb-logo-grad-${uid}`
const glossId = `fb-logo-gloss-${uid}`
</script>

<template>
  <svg
    class="fb-logo"
    :class="{ 'fb-logo--glow': glow }"
    :width="size"
    :height="size"
    viewBox="0 0 64 64"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : 'true'"
  >
    <defs>
      <linearGradient :id="gradId" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#7B5CFF" />
        <stop offset="0.55" stop-color="#A855F7" />
        <stop offset="1" stop-color="#FF4FDB" />
      </linearGradient>
      <linearGradient :id="glossId" x1="0" y1="0" x2="0" y2="64" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.28" />
        <stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0" />
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="64" height="64" rx="16" :fill="`url(#${gradId})`" />
    <rect x="0" y="0" width="64" height="64" rx="16" :fill="`url(#${glossId})`" />
    <path
      d="M11 33h8.5l3.6-7.5 5.2 17 5.6-26 5 21.5 2.8-6.5 2.3 1.5H53"
      fill="none"
      stroke="#FFFFFF"
      stroke-width="3.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
</template>

<style scoped>
.fb-logo {
  flex: none;
}
.fb-logo--glow {
  filter: drop-shadow(0 0 18px rgba(123, 92, 255, 0.55)) drop-shadow(0 0 36px rgba(255, 79, 219, 0.2));
}
</style>
