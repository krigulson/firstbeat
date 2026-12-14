<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import QRCode from 'qrcode'

const props = withDefaults(defineProps<{ value: string; size?: number; alt: string }>(), { size: 180 })

const src = ref<string | null>(null)

watchEffect(async () => {
  const value = props.value
  const size = props.size
  try {
    // Rendered as a PNG data URL into <img> — no v-html / inline SVG strings.
    src.value = await QRCode.toDataURL(value, {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B0814', light: '#FFFFFF' },
    })
  } catch {
    src.value = null
  }
})
</script>

<template>
  <div class="fb-qr" :style="{ width: `${size}px`, height: `${size}px` }">
    <img v-if="src" :src="src" :alt="alt" :width="size" :height="size" />
  </div>
</template>

<style scoped>
.fb-qr {
  flex: none;
  padding: 8px;
  border-radius: var(--fb-radius-md);
  background: #fff;
  box-shadow: 0 0 0 1px rgba(167, 139, 250, 0.4), 0 0 30px rgba(123, 92, 255, 0.35);
  box-sizing: content-box;
}
.fb-qr img {
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}
</style>
