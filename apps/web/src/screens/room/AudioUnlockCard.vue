<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import { usePlaybackStore } from '@/stores/playback'

withDefaults(defineProps<{ size?: 'md' | 'lg' }>(), { size: 'md' })

const playback = usePlaybackStore()
const { t } = useI18n()
</script>

<template>
  <div class="fb-unlock" :class="[`fb-unlock--${size}`, { 'is-on': playback.audioUnlocked && !playback.needsUnlock }]">
    <template v-if="!playback.audioUnlocked || playback.needsUnlock">
      <button type="button" class="fb-unlock__tap" @click="playback.unlockAudio()">
        <span class="fb-unlock__icon"><AppIcon name="volume" :size="size === 'lg' ? 44 : 30" /></span>
        <span class="fb-unlock__title">{{ t('audio.enableTitle') }}</span>
        <span class="fb-unlock__body">{{ t('audio.enableBody') }}</span>
      </button>
    </template>
    <div v-else class="fb-unlock__ok" role="status">
      <AppIcon name="volume" :size="20" />
      <span>{{ t('audio.enabled') }}</span>
      <AppButton variant="ghost" size="sm" @click="playback.unlockAudio(true)">{{ t('audio.testSound') }}</AppButton>
    </div>
    <p class="fb-unlock__label">{{ t('audio.demoLabel') }}</p>
  </div>
</template>

<style scoped>
.fb-unlock {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}
.fb-unlock__tap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 22px 18px;
  border-radius: var(--fb-radius-lg);
  border: 2px dashed rgba(0, 229, 255, 0.55);
  background: radial-gradient(circle at 50% 0%, rgba(0, 229, 255, 0.16), rgba(27, 21, 48, 0.8) 70%);
  color: var(--fb-text);
  text-align: center;
  animation: fb-unlock-glow 2s ease-in-out infinite;
}
@keyframes fb-unlock-glow {
  0%,
  100% {
    box-shadow: 0 0 0 rgba(0, 229, 255, 0);
    border-color: rgba(0, 229, 255, 0.45);
  }
  50% {
    box-shadow: 0 0 32px rgba(0, 229, 255, 0.35);
    border-color: rgba(0, 229, 255, 0.9);
  }
}
.fb-unlock--lg .fb-unlock__tap {
  padding: 40px 30px;
}
.fb-unlock__icon {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: linear-gradient(135deg, #00b8d4, #7b5cff);
  box-shadow: 0 0 24px rgba(0, 229, 255, 0.45);
}
.fb-unlock--lg .fb-unlock__icon {
  width: 96px;
  height: 96px;
}
.fb-unlock__title {
  font-family: var(--fb-font-display);
  font-size: 1.3rem;
  font-weight: 700;
}
.fb-unlock--lg .fb-unlock__title {
  font-size: 2rem;
}
.fb-unlock__body {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
  max-width: 34ch;
}
.fb-unlock__ok {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 6px 6px 14px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid rgba(34, 197, 94, 0.4);
  background: rgba(34, 197, 94, 0.1);
  color: #7ff0a8;
  font-weight: 600;
}
.fb-unlock__ok span {
  flex: 1;
}
.fb-unlock__label {
  font-size: 0.78rem;
  color: var(--fb-text-muted);
  text-align: center;
}
</style>
