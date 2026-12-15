<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import { providerReasonMessage } from '@/i18n/errors'
import { useProvidersStore } from '@/stores/providers'

const open = defineModel<boolean>('open', { default: false })

const providers = useProvidersStore()
const { t } = useI18n()

watch(open, (o) => {
  if (o) void providers.load(true)
})

const spotifyOn = computed(() => providers.mode('spotify')?.available === true)

const rows = computed(() => {
  const order = ['manual', 'demo', 'spotify'] as const
  return order.map((mode) => {
    const info = providers.mode(mode)
    return {
      mode,
      available: info?.available ?? false,
      known: info != null,
      real: info?.isRealAudio ?? mode !== 'demo',
      reason: info && !info.available ? providerReasonMessage(info.unavailableReason) : null,
    }
  })
})
</script>

<template>
  <BottomSheet v-model:open="open" :title="t('providers.title')">
    <p class="fb-prov__intro">{{ t('providers.intro') }}</p>
    <p v-if="providers.status === 'loading' && !providers.info" class="fb-prov__state">{{ t('providers.loading') }}</p>
    <p v-else-if="providers.status === 'error'" class="fb-prov__state fb-prov__state--err" role="alert">
      {{ t('providers.offline') }}
    </p>
    <ul v-if="providers.info" class="fb-prov__list">
      <li v-for="row in rows" :key="row.mode" class="fb-prov__row" :class="{ 'is-off': !row.available }">
        <span class="fb-prov__icon" :class="`fb-prov__icon--${row.mode}`">
          <AppIcon :name="row.mode === 'manual' ? 'speaker' : row.mode === 'demo' ? 'sparkles' : 'radio'" :size="22" />
        </span>
        <div class="fb-prov__text">
          <div class="fb-prov__title">
            {{ t(`playbackModes.${row.mode}`) }}
            <AppPill :tone="row.real ? 'info' : 'muted'" size="sm">
              {{ row.real ? t('providers.realAudio') : t('providers.synthAudio') }}
            </AppPill>
          </div>
          <p class="fb-prov__desc">
            {{ row.mode === 'spotify' ? (row.available ? t('playbackModes.spotifyDescEnabled') : row.reason ?? t('playbackModes.spotifyDesc')) : t(`playbackModes.${row.mode}Desc`) }}
          </p>
        </div>
        <AppIcon
          :name="row.available ? 'check-circle' : 'x-circle'"
          :size="22"
          :class="row.available ? 'fb-prov__ok' : 'fb-prov__no'"
          :label="row.available ? t('providers.available') : t('providers.unavailable')"
        />
      </li>
    </ul>
    <div class="fb-prov__spotify">
      <h3>{{ t('providers.spotifyTitle') }} — {{ spotifyOn ? t('providers.spotifyStatusEnabled') : t('providers.spotifyStatus') }}</h3>
      <p>{{ spotifyOn ? t('spotify.testingNote') : t('providers.spotifyExplainer') }}</p>
    </div>
    <p v-if="providers.builtinCatalog?.trackCount" class="fb-prov__catalog">
      <AppIcon name="list" :size="16" />
      {{ t('providers.catalogTitle') }} · {{ t('providers.catalogTracks', { n: providers.builtinCatalog.trackCount }) }}
    </p>
  </BottomSheet>
</template>

<style scoped>
.fb-prov__intro {
  color: var(--fb-text-muted);
  margin-bottom: 14px;
}
.fb-prov__state {
  padding: 12px 0;
  color: var(--fb-text-muted);
}
.fb-prov__state--err {
  color: #ff9cae;
}
.fb-prov__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fb-prov__row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px;
  border-radius: var(--fb-radius-md);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.55);
}
.fb-prov__row.is-off {
  opacity: 0.75;
}
.fb-prov__icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  flex: none;
  background: rgba(123, 92, 255, 0.3);
}
.fb-prov__icon--manual {
  background: linear-gradient(135deg, #22c55e, #00b8d4);
}
.fb-prov__icon--demo {
  background: linear-gradient(135deg, #7b5cff, #ff4fdb);
}
.fb-prov__icon--spotify {
  background: #3a3352;
}
.fb-prov__text {
  flex: 1;
  min-width: 0;
}
.fb-prov__title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-weight: 600;
}
.fb-prov__desc {
  margin-top: 4px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-prov__ok {
  color: var(--fb-green);
}
.fb-prov__no {
  color: var(--fb-text-faint);
}
.fb-prov__spotify {
  margin-top: 16px;
  padding: 14px;
  border-radius: var(--fb-radius-md);
  background: rgba(255, 176, 32, 0.08);
  border: 1px solid rgba(255, 176, 32, 0.3);
}
.fb-prov__spotify h3 {
  font-size: 1rem;
  margin-bottom: 6px;
}
.fb-prov__spotify p {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-prov__catalog {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
</style>
