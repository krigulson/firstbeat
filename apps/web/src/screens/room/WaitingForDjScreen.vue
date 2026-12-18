<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import EqualizerBars from '@/design-system/components/EqualizerBars.vue'
import LeaderboardList from '@/design-system/components/LeaderboardList.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import AppCard from '@/design-system/components/AppCard.vue'
import { AUTO_DJ_ID } from '@firstbeat/shared'
import AppIcon from '@/design-system/components/AppIcon.vue'
import { useRoomStore } from '@/stores/room'
import { usePreferencesStore } from '@/stores/preferences'
import AppButton from '@/design-system/components/AppButton.vue'

const room = useRoomStore()
const prefs = usePreferencesStore()
const { t } = useI18n()
const dj = computed(() => room.dj)
const autoDj = computed(() => room.round?.djId === AUTO_DJ_ID)
const locked = computed(() => !!room.round?.trackSelected)
const totalMs = computed(() => (room.publicState?.settings.trackSelectionTimeSec ?? 30) * 1000)
</script>

<template>
  <section class="fb-wait">
    <div class="fb-wait__stage" aria-live="polite">
      <div class="fb-wait__avatar">
        <span class="fb-wait__pulse" aria-hidden="true" />
        <span class="fb-wait__pulse fb-wait__pulse--2" aria-hidden="true" />
        <span v-if="autoDj" class="fb-wait__auto" aria-hidden="true"
          ><AppIcon name="sparkles" :size="56"
        /></span>
        <PlayerAvatar v-else-if="dj" :avatar="dj.avatar" :size="116" dj highlight />
      </div>
      <h1 class="fb-wait__title">
        {{
          locked
            ? t('dj.trackSelected')
            : autoDj
              ? t('autoDj.picking')
              : t('dj.waitingTitle', { name: dj?.name ?? '' })
        }}
      </h1>
      <p class="fb-wait__hint">{{ autoDj ? t('autoDj.hint') : t('dj.waitingHint') }}</p>
      <CountdownRing
        v-if="!locked && !autoDj"
        :deadline="room.publicState?.deadline ?? null"
        :total-ms="totalMs"
        :size="64"
      />
    </div>
    <AppButton
      v-if="!autoDj && !room.isSpectator"
      variant="secondary"
      block
      icon="music"
      data-testid="open-queue"
      @click="prefs.queueOpen = true"
    >
      {{ room.myQueue.length ? t('queue.openCount', { n: room.myQueue.length }) : t('queue.open') }}
    </AppButton>
    <AppCard padding="sm" class="fb-wait__board">
      <LeaderboardList
        v-if="room.publicState"
        :players="room.publicState.players"
        :me-id="room.participantId"
        :limit="4"
        size="sm"
      />
    </AppCard>
    <EqualizerBars class="fb-wait__eq" :active="true" :count="22" />
  </section>
</template>

<style scoped>
.fb-wait {
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
}
.fb-wait__stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  text-align: center;
}
.fb-wait__avatar {
  position: relative;
  display: grid;
  place-items: center;
  width: 180px;
  height: 180px;
}
.fb-wait__pulse {
  position: absolute;
  inset: 20px;
  border-radius: 50%;
  border: 2px solid rgba(0, 229, 255, 0.5);
  animation: fb-wait-ring 2.2s ease-out infinite;
}
.fb-wait__pulse--2 {
  animation-delay: 1.1s;
  border-color: rgba(255, 79, 219, 0.5);
}
.fb-wait__title {
  font-size: 1.5rem;
}
.fb-wait__hint {
  color: var(--fb-text-muted);
}
.fb-wait__eq {
  margin: 0 -20px -20px;
  width: calc(100% + 40px);
  height: 70px;
}
@keyframes fb-wait-ring {
  from {
    transform: scale(0.8);
    opacity: 0.9;
  }
  to {
    transform: scale(1.35);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .fb-wait__pulse {
    animation: none;
    opacity: 0.4;
  }
}
.fb-wait__auto {
  position: relative;
  display: grid;
  place-items: center;
  width: 116px;
  height: 116px;
  border-radius: 50%;
  background: var(--fb-gradient-primary);
  color: #fff;
}
</style>
