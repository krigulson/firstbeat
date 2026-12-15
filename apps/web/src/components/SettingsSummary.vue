<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CRITERION_IDS, type RoomSettings } from '@firstbeat/shared'
import AppIcon from '@/design-system/components/AppIcon.vue'
import type { IconName } from '@/design-system/icons'

const props = defineProps<{ settings: RoomSettings }>()
const { t } = useI18n()

const rows = computed<Array<{ icon: IconName; label: string; value: string }>>(() => {
  const s = props.settings
  const criteria = CRITERION_IDS.filter((c) => s.criteria[c].enabled)
    .map((c) => `${t(`criteria.${c}`)} ${t('common.pointsShort', { n: s.criteria[c].points })}`)
    .join(' · ')
  return [
    { icon: 'music', label: t('settings.category'), value: s.categoryIds.map((c) => t(`categories.${c}`)).join(' + ') },
    { icon: 'target', label: t('settings.gameMode'), value: criteria },
    { icon: 'equalizer', label: t('settings.clipLength'), value: t('common.seconds', { n: s.clipDurationSec }) },
    { icon: 'bars', label: t('settings.rounds'), value: String(s.rounds) },
    { icon: 'timer', label: t('settings.answerTime'), value: t('common.seconds', { n: s.answerTimeSec }) },
    ...(s.songSource === 'playlists' && s.playbackMode === 'spotify'
      ? [{ icon: 'list' as const, label: t('songSource.title'), value: t('songSource.playlists') }]
      : []),
    s.djMode === 'auto'
      ? { icon: 'sparkles', label: t('settings.autoDj'), value: t('autoDj.summary') }
      : { icon: 'swap', label: t('settings.djRotation'), value: t(`djRotation.${s.djRotation}`) },
    { icon: 'eye', label: t('settings.validationMode'), value: t(`validationModes.${s.validationMode}`) },
    { icon: 'check-circle', label: t('settings.stealing'), value: s.stealingEnabled ? t('common.on') : t('common.off') },
    { icon: 'shuffle', label: t('settings.randomClipStart'), value: s.randomClipStart ? t('common.on') : t('common.off') },
    { icon: 'speaker', label: t('settings.playbackMode'), value: t(`playbackModes.${s.playbackMode}`) },
  ]
})
</script>

<template>
  <dl class="fb-sum">
    <div v-for="r in rows" :key="r.label" class="fb-sum__row">
      <dt><AppIcon :name="r.icon" :size="18" />{{ r.label }}</dt>
      <dd>{{ r.value }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.fb-sum {
  margin: 0;
  display: flex;
  flex-direction: column;
}
.fb-sum__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  border-bottom: 1px solid rgba(167, 139, 250, 0.12);
}
.fb-sum__row:last-child {
  border-bottom: 0;
}
.fb-sum dt {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--fb-text-muted);
}
.fb-sum dd {
  margin: 0;
  font-weight: 600;
  text-align: right;
}
</style>
