<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import CriteriaCards from '@/design-system/components/CriteriaCards.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { playerById } from '@/lib/game'
import { useRoomStore } from '@/stores/room'
import ManualPlaybackPanel from './ManualPlaybackPanel.vue'

const room = useRoomStore()
const { t } = useI18n()
const player = computed(() => playerById(room.publicState, room.round?.answeringPlayerId))
const totalMs = computed(() => (room.publicState?.settings.answerTimeSec ?? 15) * 1000)
const isManualDj = computed(() => room.publicState?.settings.playbackMode === 'manual' && room.isDj)
</script>

<template>
  <section class="fb-waitans">
    <ManualPlaybackPanel v-if="isManualDj" compact />
    <div class="fb-waitans__stage" aria-live="polite">
      <div class="fb-waitans__who">
        <PlayerAvatar v-if="player" :avatar="player.avatar" :size="104" highlight />
        <CountdownRing
          class="fb-waitans__ring"
          :deadline="room.publicState?.deadline ?? null"
          :total-ms="totalMs"
          :size="56"
        />
      </div>
      <h1 class="fb-waitans__title">
        {{
          room.publicState?.settings.answerStyle === 'aloud'
            ? t('game.waitingForAloud', { name: player?.name ?? '' })
            : t('game.waitingForAnswer', { name: player?.name ?? '' })
        }}
      </h1>
      <span class="fb-waitans__dots" aria-hidden="true"><span /><span /><span /></span>
    </div>
    <div class="fb-waitans__crit">
      <p class="fb-eyebrow">{{ t('game.remaining') }}</p>
      <CriteriaCards
        :criteria="room.round?.criteria ?? []"
        :players="room.publicState?.players ?? []"
      />
    </div>
  </section>
</template>

<style scoped>
.fb-waitans {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.fb-waitans__stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  text-align: center;
}
.fb-waitans__who {
  position: relative;
}
.fb-waitans__ring {
  position: absolute;
  right: -34px;
  bottom: -8px;
  border-radius: 50%;
  background: var(--fb-bg);
}
.fb-waitans__title {
  font-size: 1.6rem;
}
.fb-waitans__dots {
  display: inline-flex;
  gap: 6px;
}
.fb-waitans__dots span {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--fb-magenta);
  animation: fb-pulse-soft 1s ease-in-out infinite;
}
.fb-waitans__dots span:nth-child(2) {
  animation-delay: 0.2s;
}
.fb-waitans__dots span:nth-child(3) {
  animation-delay: 0.4s;
}
.fb-waitans__crit {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>
