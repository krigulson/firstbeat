<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/design-system/components/AppIcon.vue'
import CategoryPill from '@/design-system/components/CategoryPill.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import RoundHeader from '@/design-system/components/RoundHeader.vue'
import { useRoomStore } from '@/stores/room'
import ReactionPicker from '@/components/ReactionPicker.vue'

withDefaults(defineProps<{ showCategory?: boolean }>(), { showCategory: true })
defineEmits<{ menu: []; leaderboard: [] }>()

const room = useRoomStore()
const { t } = useI18n()
const roundNumber = computed(() => room.round?.number ?? 0)
const total = computed(() => room.publicState?.totalRounds ?? 0)
const categories = computed(() => room.round?.categoryIds ?? room.publicState?.settings.categoryIds ?? [])
</script>

<template>
  <header class="fb-ghead">
    <div class="fb-ghead__row">
      <IconButton icon="menu" :label="room.isHost ? t('host.controls') : t('common.menu')" @click="$emit('menu')" />
      <RoundHeader class="fb-ghead__round" :round="roundNumber" :total="total" />
      <ReactionPicker v-if="!room.isSpectator" />
      <button type="button" class="fb-ghead__score" :aria-label="t('leaderboard.open')" @click="$emit('leaderboard')">
        <AppIcon name="trophy" :size="16" />
        <span v-if="room.me" class="fb-num">{{ t('common.pointsShort', { n: room.me.score }) }}</span>
      </button>
    </div>
    <div v-if="showCategory && categories.length" class="fb-ghead__cat">
      <CategoryPill :categories="categories" />
    </div>
  </header>
</template>

<style scoped>
.fb-ghead {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  width: 100%;
}
.fb-ghead__row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
}
.fb-ghead__round {
  flex: 1;
  padding-top: 10px;
}
.fb-ghead__score {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 44px;
  min-height: 44px;
  padding: 0 10px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.6);
  color: var(--fb-gold);
  font-family: var(--fb-font-display);
  font-weight: 700;
  font-size: 0.9rem;
}
.fb-ghead__score span {
  color: var(--fb-text);
}
</style>
