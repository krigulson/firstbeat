<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/design-system/components/AppIcon.vue'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { useRoomStore } from '@/stores/room'

const open = defineModel<boolean>('open', { default: false })
const room = useRoomStore()
const { t } = useI18n()

const currentId = computed(() => {
  const c = room.publicState?.playbackSetup.controller
  return c?.kind === 'participant' ? c.id : null
})
const players = computed(() => room.publicState?.players ?? [])
const tvs = computed(() => room.publicState?.spectators ?? [])

async function pick(id: string): Promise<void> {
  const res = await room.actions.setPlaybackController(id)
  if (res.ok) open.value = false
}
</script>

<template>
  <BottomSheet v-model:open="open" :title="t('playbackSetup.demoPickTitle')">
    <p class="fb-ctrl__label">{{ t('playbackSetup.demoLabel') }}</p>
    <ul class="fb-ctrl__list">
      <li v-for="p in players" :key="p.id">
        <button
          type="button"
          class="fb-ctrl__row"
          :class="{ 'is-on': currentId === p.id }"
          :disabled="!p.connected"
          :aria-pressed="currentId === p.id"
          @click="pick(p.id)"
        >
          <PlayerAvatar :avatar="p.avatar" :size="36" :online="p.connected" />
          <span class="fb-ctrl__name">
            {{ p.name }}
            <span v-if="p.id === room.participantId" class="fb-ctrl__me">{{ t('playbackSetup.thisDevice') }}</span>
            <span v-if="!p.connected" class="fb-ctrl__me">{{ t('playbackSetup.disconnected') }}</span>
          </span>
          <AppIcon v-if="currentId === p.id" name="check-circle" :size="22" class="fb-ctrl__check" />
        </button>
      </li>
      <li v-for="(tv, i) in tvs" :key="tv.id">
        <button
          type="button"
          class="fb-ctrl__row"
          :class="{ 'is-on': currentId === tv.id }"
          :disabled="!tv.connected"
          :aria-pressed="currentId === tv.id"
          @click="pick(tv.id)"
        >
          <span class="fb-ctrl__tv"><AppIcon name="tv" :size="20" /></span>
          <span class="fb-ctrl__name">
            {{ t('playbackSetup.tvDevice', { n: i + 1 }) }}
            <span v-if="!tv.connected" class="fb-ctrl__me">{{ t('playbackSetup.disconnected') }}</span>
          </span>
          <AppIcon v-if="currentId === tv.id" name="check-circle" :size="22" class="fb-ctrl__check" />
        </button>
      </li>
    </ul>
    <p v-if="!tvs.length" class="fb-ctrl__hint">
      <AppIcon name="info" :size="16" />
      {{ t('playbackSetup.noTvHint') }}
    </p>
  </BottomSheet>
</template>

<style scoped>
.fb-ctrl__label {
  margin-bottom: 12px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-ctrl__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.fb-ctrl__row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 8px 12px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.55);
  color: var(--fb-text);
  text-align: left;
}
.fb-ctrl__row.is-on {
  border-color: rgba(167, 139, 250, 0.85);
  background: rgba(123, 92, 255, 0.22);
}
.fb-ctrl__row:disabled {
  opacity: 0.5;
}
.fb-ctrl__name {
  flex: 1;
  display: flex;
  flex-direction: column;
  font-weight: 600;
}
.fb-ctrl__me {
  font-size: var(--fb-text-sm);
  font-weight: 400;
  color: var(--fb-text-muted);
}
.fb-ctrl__tv {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: rgba(0, 229, 255, 0.18);
  color: var(--fb-cyan);
}
.fb-ctrl__check {
  color: var(--fb-green);
}
.fb-ctrl__hint {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
</style>
