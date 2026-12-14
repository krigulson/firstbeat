<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CategoryId } from '@firstbeat/shared'

const props = withDefaults(defineProps<{ categories: readonly CategoryId[]; size?: 'md' | 'lg' | 'xl' }>(), { size: 'md' })

const { t } = useI18n()
const text = computed(() => props.categories.map((c) => t(`categories.${c}`)).join(' + '))
</script>

<template>
  <span class="fb-catpill" :class="`fb-catpill--${size}`">{{ text }}</span>
</template>

<style scoped>
.fb-catpill {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  border-radius: var(--fb-radius-sm);
  border: 1px solid rgba(167, 139, 250, 0.38);
  background: linear-gradient(180deg, rgba(76, 56, 140, 0.65), rgba(52, 38, 100, 0.65));
  box-shadow: 0 0 18px rgba(123, 92, 255, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  color: var(--fb-text);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fb-catpill--md {
  padding: 7px 16px;
  font-size: 0.95rem;
}
.fb-catpill--lg {
  padding: 10px 22px;
  font-size: 1.15rem;
}
.fb-catpill--xl {
  padding: 14px 32px;
  font-size: 1.6rem;
  font-weight: 700;
  border-radius: 999px;
}
</style>
