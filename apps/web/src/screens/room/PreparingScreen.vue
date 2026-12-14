<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AudioVisualizer from '@/design-system/components/AudioVisualizer.vue'
import { useRoomStore } from '@/stores/room'
import AudioUnlockCard from './AudioUnlockCard.vue'
import ManualPlaybackPanel from './ManualPlaybackPanel.vue'

const room = useRoomStore()
const { t } = useI18n()

const mode = computed(() => room.publicState?.settings.playbackMode ?? 'manual')
const isManualDj = computed(() => mode.value === 'manual' && room.isDj)
const isDemoController = computed(() => mode.value === 'demo' && room.isPlaybackController)
const waitingText = computed(() => {
  const setup = room.publicState?.playbackSetup
  if (mode.value === 'manual') return t('preparing.manualWaiting', { name: room.dj?.name ?? '' })
  if (setup?.controller?.kind === 'participant') return t('preparing.demoWaiting', { name: setup.controller.name })
  return t('preparing.serverWaiting')
})
</script>

<template>
  <section class="fb-prep">
    <ManualPlaybackPanel v-if="isManualDj" />
    <template v-else>
      <div class="fb-prep__stage">
        <AudioVisualizer :size="220" :active="false" :show-beams="false" />
        <h1 class="fb-prep__title">{{ t('preparing.title') }}</h1>
        <p class="fb-prep__hint">{{ waitingText }}</p>
      </div>
      <AudioUnlockCard v-if="isDemoController" />
    </template>
  </section>
</template>

<style scoped>
.fb-prep {
  display: flex;
  flex-direction: column;
  gap: 18px;
  flex: 1;
  justify-content: center;
}
.fb-prep__stage {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  text-align: center;
}
.fb-prep__title {
  font-size: 1.5rem;
  margin-top: 10px;
}
.fb-prep__hint {
  color: var(--fb-text-muted);
}
</style>
