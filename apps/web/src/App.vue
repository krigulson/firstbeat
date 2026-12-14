<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import ConfirmDialog from '@/design-system/components/ConfirmDialog.vue'
import ToastHost from '@/design-system/components/ToastHost.vue'

const { t } = useI18n()
</script>

<template>
  <a class="fb-skip" href="#main">{{ t('app.skipToContent') }}</a>
  <RouterView v-slot="{ Component, route }">
    <Transition name="fb-fade" mode="out-in">
      <component :is="Component" :key="route.meta.transitionKey ?? route.path" />
    </Transition>
  </RouterView>
  <ToastHost />
  <ConfirmDialog />
</template>

<style>
.fb-skip {
  position: absolute;
  left: 12px;
  top: -60px;
  z-index: 3000;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--fb-purple);
  color: #fff;
  font-weight: 600;
  text-decoration: none;
}
.fb-skip:focus {
  top: calc(var(--fb-safe-top) + 8px);
}
</style>
