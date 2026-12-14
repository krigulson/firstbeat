<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { SUPPORTED_LOCALES } from '@/i18n'
import { useIdentityStore } from '@/stores/identity'

const identity = useIdentityStore()
const { t } = useI18n()
</script>

<template>
  <div class="fb-lang" role="group" :aria-label="t('language.label')">
    <button
      v-for="l in SUPPORTED_LOCALES"
      :key="l"
      type="button"
      class="fb-lang__opt"
      :class="{ 'is-active': identity.locale === l }"
      :aria-pressed="identity.locale === l"
      :lang="l"
      :aria-label="t(`language.${l}`)"
      @click="identity.setLocale(l)"
    >
      {{ l.toUpperCase() }}
    </button>
  </div>
</template>

<style scoped>
.fb-lang {
  display: inline-flex;
  padding: 3px;
  border-radius: 999px;
  border: 1px solid var(--fb-border);
  background: rgba(20, 15, 36, 0.7);
}
.fb-lang__opt {
  min-width: 44px;
  min-height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--fb-text-muted);
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.fb-lang__opt.is-active {
  background: rgba(123, 92, 255, 0.4);
  color: var(--fb-text);
}
</style>
