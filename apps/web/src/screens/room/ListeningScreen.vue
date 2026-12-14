<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import AudioVisualizer from '@/design-system/components/AudioVisualizer.vue'
import BuzzerButton from '@/design-system/components/BuzzerButton.vue'
import CriteriaCards from '@/design-system/components/CriteriaCards.vue'
import EqualizerBars from '@/design-system/components/EqualizerBars.vue'
import { HAPTICS, haptic } from '@/design-system/effects'
import type { BuzzerState } from '@/design-system/types'
import { playerById } from '@/lib/game'
import { useRoomStore } from '@/stores/room'
import ClipProgress from './ClipProgress.vue'
import ManualPlaybackPanel from './ManualPlaybackPanel.vue'

const room = useRoomStore()
const { t } = useI18n()

const isSteal = computed(() => room.phase === 'STEAL')
const isManualDj = computed(() => room.publicState?.settings.playbackMode === 'manual' && room.isDj)
const openCriteria = computed(() => (room.round?.criteria ?? []).filter((c) => c.status === 'open'))

const pending = ref(false)
const won = ref(false)
const lostTo = ref<string | null>(null)

// A new buzz window resets the local press state.
watch(
  () => room.round?.buzzer.windowId,
  () => {
    pending.value = false
    won.value = false
    lostTo.value = null
  },
)

const winner = computed(() => {
  const id = room.round?.activeBuzz?.playerId ?? lostTo.value
  return id && id !== room.participantId ? playerById(room.publicState, id) : null
})

const buzzerState = computed<BuzzerState>(() => {
  if (won.value) return 'won'
  if (pending.value) return 'pending'
  if (winner.value) return 'locked'
  return room.privateState?.canBuzz ? 'ready' : 'disabled'
})

const buzzerLabel = computed(() => {
  switch (buzzerState.value) {
    case 'won':
      return t('game.buzzLockedYou')
    case 'pending':
      return t('game.buzzSending')
    case 'locked':
      return t('game.buzzLocked', { name: winner.value?.name ?? '' })
    case 'ready':
      return t('game.buzz')
    default: {
      const reason = room.privateState?.buzzBlockedReason
      if (reason === 'already_buzzed') return t('game.buzzAlreadyBuzzed')
      if (reason === 'answered_wrong') return t('game.buzzAnsweredWrong')
      if (isSteal.value) return t('game.stealNotEligible')
      return t('game.buzzNotOpen')
    }
  }
})

async function press(): Promise<void> {
  if (pending.value) return
  pending.value = true
  const res = await room.actions.buzz()
  pending.value = false
  if (res.ok && res.data.accepted) {
    won.value = true
    haptic(HAPTICS.win)
  } else if (res.ok) {
    lostTo.value = res.data.winnerId
    haptic(HAPTICS.lose)
  }
}
</script>

<template>
  <section class="fb-listen" :class="{ 'is-steal': isSteal }">
    <!-- DJ -->
    <template v-if="room.isDj">
      <ManualPlaybackPanel v-if="isManualDj" />
      <div v-else class="fb-listen__dj">
        <AudioVisualizer :size="240" :active="room.round?.playback.status === 'playing'" />
        <p class="fb-listen__dj-title"><AppIcon name="headphones" :size="22" /> {{ t('game.youAreDj') }}</p>
        <p class="fb-listen__dj-hint">{{ t('game.youAreDjHint') }}</p>
      </div>
      <ClipProgress />
      <CriteriaCards :criteria="room.round?.criteria ?? []" :players="room.publicState?.players ?? []" />
    </template>

    <!-- Guessers -->
    <template v-else>
      <div v-if="isSteal" class="fb-listen__steal" aria-live="polite">
        <AppPill tone="accent" size="lg" icon="hand">{{ t('game.stealTitle') }}</AppPill>
        <p class="fb-listen__steal-hint">
          {{ room.privateState?.canBuzz ? t('game.stealEligible') : t('game.stealHint') }}
        </p>
        <div class="fb-listen__chips">
          <AppPill v-for="c in openCriteria" :key="c.id" tone="gold">
            {{ t(`criteria.${c.id}`) }} · {{ t('common.pointsShort', { n: c.points }) }}
          </AppPill>
        </div>
      </div>
      <div class="fb-listen__arena">
        <AudioVisualizer class="fb-listen__viz" :size="360" :active="room.round?.playback.status === 'playing'" :show-beams="false" />
        <BuzzerButton
          class="fb-listen__buzzer"
          :state="buzzerState"
          :label="buzzerLabel"
          :aria-label="`${t('game.buzzLabel')}: ${buzzerLabel}`"
          :size="272"
          @press="press"
        />
      </div>
      <ClipProgress />
    </template>

    <EqualizerBars class="fb-listen__eq" :tone="room.isDj ? 'purple' : 'magenta'" :active="room.round?.playback.status === 'playing'" />
  </section>
</template>

<style scoped>
.fb-listen {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
  flex: 1;
}
.fb-listen__arena {
  position: relative;
  flex: 1;
  display: grid;
  place-items: center;
  width: 100%;
  min-height: 330px;
}
.fb-listen__viz {
  position: absolute;
  opacity: 0.85;
}
.fb-listen__buzzer {
  position: relative;
}
.fb-listen__steal {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
  animation: fb-pop-in 0.4s var(--fb-ease-spring) both;
}
.fb-listen__steal-hint {
  color: var(--fb-text-muted);
}
.fb-listen__chips {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.fb-listen__dj {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  padding-top: 10px;
}
.fb-listen__dj-title {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 16px;
  font-family: var(--fb-font-display);
  font-size: 1.5rem;
  font-weight: 700;
}
.fb-listen__dj-hint {
  color: var(--fb-text-muted);
  max-width: 30ch;
}
.fb-listen__eq {
  margin: auto -20px -20px;
  width: calc(100% + 40px);
}
</style>
