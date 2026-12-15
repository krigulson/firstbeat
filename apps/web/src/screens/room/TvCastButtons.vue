<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TvDeviceInfo } from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import { useToastStore } from '@/stores/toasts'
import { useTvStore } from '@/stores/tv'

/** Host only: one-click "Show on TV" for LG webOS TVs the server found on the home network. */
const tv = useTvStore()
const toasts = useToastStore()
const { t } = useI18n()

onMounted(() => void tv.load())

async function show(device: TvDeviceInfo): Promise<void> {
  const result = await tv.open(device.id)
  if (result === 'opened') toasts.success(t('tvCast.opened'))
  else toasts.error(t(`tvCast.results.${result}`))
}
</script>

<template>
  <div v-if="tv.enabled && tv.devices.length" class="fb-cast">
    <AppButton
      v-for="d in tv.devices"
      :key="d.id"
      variant="secondary"
      size="sm"
      icon="tv"
      :loading="tv.openingId === d.id"
      :disabled="tv.openingId !== null && tv.openingId !== d.id"
      data-testid="tv-cast"
      @click="show(d)"
    >
      {{ tv.devices.length > 1 ? t('tvCast.showOn', { name: d.name }) : t('tvCast.show') }}
    </AppButton>
    <p v-if="tv.openingId" class="fb-cast__hint" role="status">
      {{ tv.devices.find((d) => d.id === tv.openingId)?.paired ? t('tvCast.opening') : t('tvCast.openingFirst') }}
    </p>
  </div>
</template>

<style scoped>
.fb-cast {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.fb-cast__hint {
  width: 100%;
  font-size: var(--fb-text-sm);
  color: var(--fb-gold);
}
</style>
