<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppCard from '@/design-system/components/AppCard.vue'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import LeaderboardList from '@/design-system/components/LeaderboardList.vue'
import { TIMING } from '@firstbeat/shared'
import { useRoomStore } from '@/stores/room'

withDefaults(defineProps<{ size?: 'md' | 'lg' }>(), { size: 'md' })

const room = useRoomStore()
const { t } = useI18n()
const state = computed(() => room.publicState!)
const isLast = computed(() => (room.round?.number ?? 0) >= state.value.totalRounds)
const roundPoints = computed(() => room.round?.reveal?.roundPoints ?? room.lastReveal?.reveal.roundPoints ?? null)
</script>

<template>
  <section class="fb-rc" :class="`fb-rc--${size}`">
    <header class="fb-rc__head">
      <h1 class="fb-rc__title">{{ t('roundComplete.title', { n: room.round?.number ?? 0 }) }}</h1>
      <CountdownRing :deadline="state.deadline" :total-ms="TIMING.roundCompleteMs" :size="44" :urgent-at="0" />
    </header>
    <AppCard padding="md">
      <LeaderboardList
        :players="state.players"
        :previous-ranks="state.previousRanks"
        :me-id="room.participantId"
        :round-points="roundPoints"
        show-changes
        :size="size === 'lg' ? 'lg' : 'md'"
      />
    </AppCard>
    <p class="fb-rc__next">{{ isLast ? t('roundComplete.lastRound') : t('roundComplete.next') }}</p>
  </section>
</template>

<style scoped>
.fb-rc {
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
}
.fb-rc__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fb-rc__title {
  font-size: 1.6rem;
}
.fb-rc__next {
  margin-top: auto;
  text-align: center;
  color: var(--fb-text-muted);
}
</style>
