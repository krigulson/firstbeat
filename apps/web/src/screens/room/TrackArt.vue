<script setup lang="ts">
import { computed, ref } from 'vue'
import { hashString } from '@firstbeat/shared'
import AppIcon from '@/design-system/components/AppIcon.vue'

/** Album artwork, or a deterministic gradient placeholder when there is none (or it fails to load). */
const props = withDefaults(defineProps<{ url: string | null; seed: string; size?: number; alt?: string }>(), {
  size: 56,
  alt: '',
})

const failed = ref(false)
const placeholder = computed(() => {
  const h = hashString(props.seed) % 360
  return `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 60) % 360} 70% 35%))`
})
</script>

<template>
  <div class="fb-art" :style="{ width: `${size}px`, height: `${size}px` }">
    <img v-if="url && !failed" :src="url" :alt="alt" :width="size" :height="size" loading="lazy" @error="failed = true" />
    <div v-else class="fb-art__ph" :style="{ background: placeholder }" :aria-label="alt || undefined" :role="alt ? 'img' : undefined">
      <AppIcon name="vinyl" :size="Math.round(size * 0.5)" />
    </div>
  </div>
</template>

<style scoped>
.fb-art {
  flex: none;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.35);
}
.fb-art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.fb-art__ph {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.85);
}
</style>
