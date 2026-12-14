<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/design-system/components/AppIcon.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import RoundHeader from '@/design-system/components/RoundHeader.vue'
import { useRoomStore } from '@/stores/room'

const room = useRoomStore()
const { t } = useI18n()
const dj = computed(() => room.dj)
const isMe = computed(() => !!dj.value && dj.value.id === room.participantId)
</script>

<template>
  <section class="fb-announce" aria-live="polite">
    <RoundHeader :round="room.round?.number ?? 0" :total="room.publicState?.totalRounds ?? 0" />
    <div class="fb-announce__stage">
      <div class="fb-announce__spot" aria-hidden="true" />
      <p class="fb-announce__eyebrow">
        <AppIcon name="headphones" :size="18" />
        {{ t('djAnnounce.title') }}
      </p>
      <div v-if="dj" class="fb-announce__avatar">
        <PlayerAvatar :avatar="dj.avatar" :size="148" highlight dj />
      </div>
      <h1 class="fb-announce__title">
        {{ isMe ? t('djAnnounce.you') : t('djAnnounce.other', { name: dj?.name ?? '' }) }}
      </h1>
      <p class="fb-announce__hint">{{ isMe ? t('djAnnounce.youHint') : t('djAnnounce.otherHint') }}</p>
    </div>
  </section>
</template>

<style scoped>
.fb-announce {
  display: flex;
  flex-direction: column;
  flex: 1;
}
.fb-announce__stage {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
  text-align: center;
}
.fb-announce__spot {
  position: absolute;
  top: 8%;
  left: 50%;
  width: 360px;
  height: 360px;
  transform: translateX(-50%);
  background: conic-gradient(from 180deg, rgba(0, 229, 255, 0.25), rgba(255, 79, 219, 0.3), rgba(123, 92, 255, 0.25), rgba(0, 229, 255, 0.25));
  border-radius: 50%;
  filter: blur(50px);
  opacity: 0.8;
  animation: fb-spin 8s linear infinite;
  pointer-events: none;
}
.fb-announce__eyebrow {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid rgba(0, 229, 255, 0.4);
  background: rgba(0, 229, 255, 0.1);
  color: #8ff3ff;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  font-size: 0.8rem;
}
.fb-announce__avatar {
  position: relative;
  animation: fb-announce-in 0.9s var(--fb-ease-spring) both;
}
.fb-announce__title {
  position: relative;
  font-size: 2.1rem;
  animation: fb-announce-text 0.7s 0.25s var(--fb-ease-out) both;
}
.fb-announce__hint {
  position: relative;
  color: var(--fb-text-muted);
  animation: fb-announce-text 0.7s 0.4s var(--fb-ease-out) both;
}
@keyframes fb-announce-in {
  from {
    opacity: 0;
    transform: scale(0.3) rotate(-25deg);
  }
  to {
    opacity: 1;
    transform: scale(1) rotate(0);
  }
}
@keyframes fb-announce-text {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
