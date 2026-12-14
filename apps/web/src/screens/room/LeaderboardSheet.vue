<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import LeaderboardList from '@/design-system/components/LeaderboardList.vue'
import { useRoomStore } from '@/stores/room'

const open = defineModel<boolean>('open', { default: false })
const room = useRoomStore()
const { t } = useI18n()
</script>

<template>
  <BottomSheet v-model:open="open" :title="t('leaderboard.title')">
    <LeaderboardList
      v-if="room.publicState"
      :players="room.publicState.players"
      :previous-ranks="room.publicState.previousRanks"
      :me-id="room.participantId"
      show-changes
    />
  </BottomSheet>
</template>
