<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/design-system/components/AppIcon.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { playerById } from '@/lib/game'
import { useRoomStore } from '@/stores/room'
import ManualPlaybackPanel from './ManualPlaybackPanel.vue'

const room = useRoomStore()
const { t } = useI18n()
const buzz = computed(() => room.round?.activeBuzz ?? null)
const player = computed(() => playerById(room.publicState, buzz.value?.playerId ?? room.round?.answeringPlayerId))
const isMe = computed(() => !!player.value && player.value.id === room.participantId)
const isManualDj = computed(() => room.publicState?.settings.playbackMode === 'manual' && room.isDj)
</script>

<template>
  <section class="fb-locked" :class="{ 'is-me': isMe }">
    <ManualPlaybackPanel v-if="isManualDj" compact />
    <div class="fb-locked__stage" role="status" aria-live="assertive">
      <div class="fb-locked__burst" aria-hidden="true" />
      <div class="fb-locked__icon" aria-hidden="true"><AppIcon name="bolt" :size="40" /></div>
      <PlayerAvatar v-if="player" class="fb-locked__avatar" :avatar="player.avatar" :size="132" highlight />
      <h1 class="fb-locked__title">
        {{ isMe ? t('game.buzzLockedYou') : t('game.buzzLocked', { name: player?.name ?? '' }) }}
      </h1>
      <p v-if="buzz" class="fb-locked__reaction fb-num">{{ t('game.reaction', { ms: buzz.reactionMs }) }}</p>
    </div>
  </section>
</template>

<style scoped>
.fb-locked {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.fb-locked__stage {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  text-align: center;
}
.fb-locked__burst {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 420px;
  height: 420px;
  margin: -260px 0 0 -210px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 79, 219, 0.45), rgba(123, 92, 255, 0.15) 45%, transparent 70%);
  animation: fb-locked-burst 0.8s var(--fb-ease-out) both;
}
.is-me .fb-locked__burst {
  background: radial-gradient(circle, rgba(34, 197, 94, 0.45), rgba(0, 229, 255, 0.12) 45%, transparent 70%);
}
.fb-locked__icon {
  position: relative;
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #ff9cec, #ff4fdb 50%, #b0169f);
  box-shadow: var(--fb-glow-magenta);
  animation: fb-pop-in 0.4s var(--fb-ease-spring) both;
}
.is-me .fb-locked__icon {
  background: radial-gradient(circle at 35% 30%, #8ff7b5, #2fd56b 50%, #0f7a3a);
  box-shadow: var(--fb-glow-green);
}
.fb-locked__avatar {
  position: relative;
  animation: fb-pop-in 0.55s 0.1s var(--fb-ease-spring) both;
}
.fb-locked__title {
  position: relative;
  font-size: 2.2rem;
  animation: fb-pop-in 0.5s 0.2s var(--fb-ease-spring) both;
}
.fb-locked__reaction {
  position: relative;
  color: var(--fb-text-muted);
}
@keyframes fb-locked-burst {
  from {
    transform: scale(0.2);
    opacity: 0;
  }
  to {
    transform: scale(1);
    opacity: 1;
  }
}
</style>
