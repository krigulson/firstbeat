<script setup lang="ts">
withDefaults(
  defineProps<{
    padding?: 'none' | 'sm' | 'md' | 'lg'
    tone?: 'default' | 'raised' | 'accent' | 'success' | 'danger' | 'gold'
    as?: string
  }>(),
  { padding: 'md', tone: 'default', as: 'section' },
)
</script>

<template>
  <component :is="as" class="fb-card" :class="[`fb-card--p-${padding}`, `fb-card--${tone}`]">
    <slot />
  </component>
</template>

<style scoped>
.fb-card {
  position: relative;
  border-radius: var(--fb-radius-md);
  border: 1px solid var(--fb-border);
  background: var(--fb-gradient-card);
  box-shadow: var(--fb-shadow-card), inset 0 1px 0 rgba(255, 255, 255, 0.03);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
}
.fb-card--p-none {
  padding: 0;
}
.fb-card--p-sm {
  padding: 12px;
}
.fb-card--p-md {
  padding: 16px;
}
.fb-card--p-lg {
  padding: 22px;
}
.fb-card--raised {
  background: linear-gradient(180deg, rgba(46, 36, 80, 0.85), rgba(36, 28, 61, 0.85));
}
.fb-card--accent {
  border-color: rgba(167, 139, 250, 0.45);
  box-shadow: var(--fb-shadow-card), 0 0 28px rgba(123, 92, 255, 0.22);
}
.fb-card--success {
  border-color: rgba(34, 197, 94, 0.5);
  background: linear-gradient(180deg, rgba(20, 60, 40, 0.6), rgba(27, 21, 48, 0.8));
}
.fb-card--danger {
  border-color: rgba(255, 77, 106, 0.5);
  background: linear-gradient(180deg, rgba(80, 20, 40, 0.55), rgba(27, 21, 48, 0.8));
}
.fb-card--gold {
  border-color: rgba(255, 176, 32, 0.5);
  box-shadow: var(--fb-shadow-card), 0 0 28px rgba(255, 176, 32, 0.16);
}
</style>
