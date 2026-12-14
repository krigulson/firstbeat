<script setup lang="ts">
import FbLogo from './FbLogo.vue'

withDefaults(
  defineProps<{
    /** 'stacked' = icon above text (landing), 'inline' = icon left of text (headers, TV). */
    layout?: 'stacked' | 'inline' | 'text'
    size?: 'sm' | 'md' | 'lg' | 'xl'
  }>(),
  { layout: 'inline', size: 'md' },
)

const ICON_PX = { sm: 28, md: 36, lg: 72, xl: 88 } as const
</script>

<template>
  <div class="fb-wordmark" :class="[`fb-wordmark--${layout}`, `fb-wordmark--${size}`]">
    <FbLogo v-if="layout !== 'text'" :size="ICON_PX[size]" :glow="size === 'lg' || size === 'xl'" />
    <span class="fb-wordmark__text" aria-label="FIRSTBEAT">
      <span aria-hidden="true">FIRST</span><span class="fb-wordmark__beat" aria-hidden="true">BEAT</span>
    </span>
  </div>
</template>

<style scoped>
.fb-wordmark {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.fb-wordmark--stacked {
  flex-direction: column;
  gap: 18px;
}
.fb-wordmark__text {
  font-family: var(--fb-font-display);
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1;
  color: var(--fb-text);
  white-space: nowrap;
}
.fb-wordmark__beat {
  background: linear-gradient(100deg, #9b6bff 0%, #c25cf5 50%, #ff4fdb 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.fb-wordmark--sm .fb-wordmark__text {
  font-size: 1.05rem;
}
.fb-wordmark--md .fb-wordmark__text {
  font-size: 1.3rem;
}
.fb-wordmark--lg .fb-wordmark__text {
  font-size: 2.1rem;
}
.fb-wordmark--xl .fb-wordmark__text {
  font-size: 2.6rem;
}
</style>
