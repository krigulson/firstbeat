<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { PublicPlayer } from '@firstbeat/shared'
import AppIcon from './AppIcon.vue'
import PlayerAvatar from './PlayerAvatar.vue'

const props = withDefaults(
  defineProps<{
    players: readonly PublicPlayer[]
    meId?: string | null
    /** Rows become buttons (host actions / edit own profile). */
    interactive?: boolean
    /** Limit which rows are actionable when interactive (default: all). */
    selectableIds?: readonly string[] | null
    showScore?: boolean
  }>(),
  { meId: null, interactive: false, selectableIds: null, showScore: false },
)

defineEmits<{ select: [player: PublicPlayer] }>()

const { t } = useI18n()

function actionable(id: string): boolean {
  return props.interactive && (props.selectableIds == null || props.selectableIds.includes(id))
}
</script>

<template>
  <ul class="fb-plist" data-testid="player-list">
    <li v-for="p in players" :key="p.id" class="fb-plist__item">
      <component
        :is="actionable(p.id) ? 'button' : 'div'"
        :type="actionable(p.id) ? 'button' : undefined"
        class="fb-plist__row"
        :class="{ 'is-host': p.isHost, 'is-me': p.id === meId, 'is-interactive': actionable(p.id) }"
        :aria-label="actionable(p.id) ? t('lobby.playerActions', { name: p.name }) : undefined"
        @click="actionable(p.id) && $emit('select', p)"
      >
        <PlayerAvatar :avatar="p.avatar" :size="40" :dj="p.isDj" />
        <span class="fb-plist__name">
          <span class="fb-plist__name-text">{{ p.name }}</span>
          <span v-if="p.isHost" class="fb-plist__tag">({{ t('common.host') }})</span>
          <span v-if="p.id === meId" class="fb-plist__tag fb-plist__tag--me">{{ t('lobby.you') }}</span>
        </span>
        <span v-if="showScore" class="fb-plist__score fb-num">{{ t('common.pointsShort', { n: p.score }) }}</span>
        <AppIcon v-if="p.isHost" class="fb-plist__crown" name="crown" :size="20" :label="t('common.host')" />
        <span
          v-else
          class="fb-plist__presence"
          :class="p.connected ? 'is-online' : 'is-offline'"
          role="img"
          :aria-label="p.connected ? t('common.online') : t('common.offline')"
        />
        <AppIcon v-if="actionable(p.id)" class="fb-plist__more" name="more" :size="18" />
      </component>
    </li>
  </ul>
</template>

<style scoped>
.fb-plist {
  display: flex;
  flex-direction: column;
}
.fb-plist__item + .fb-plist__item {
  border-top: 1px solid rgba(167, 139, 250, 0.1);
}
.fb-plist__row {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 58px;
  padding: 8px 14px;
  border: 0;
  background: transparent;
  color: var(--fb-text);
  text-align: left;
}
.fb-plist__row.is-host {
  background: rgba(46, 36, 80, 0.55);
}
.fb-plist__item:first-child .fb-plist__row {
  border-radius: var(--fb-radius-md) var(--fb-radius-md) 0 0;
}
.fb-plist__item:last-child .fb-plist__row {
  border-radius: 0 0 var(--fb-radius-md) var(--fb-radius-md);
}
.fb-plist__item:only-child .fb-plist__row {
  border-radius: var(--fb-radius-md);
}
.fb-plist__row.is-interactive:hover {
  background: rgba(167, 139, 250, 0.08);
}
.fb-plist__name {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-weight: 500;
}
.fb-plist__name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fb-plist__tag {
  flex: none;
  color: var(--fb-text);
}
.fb-plist__tag--me {
  color: var(--fb-text-muted);
  font-size: var(--fb-text-sm);
}
.fb-plist__score {
  font-family: var(--fb-font-display);
  font-weight: 700;
}
.fb-plist__crown {
  color: var(--fb-gold);
  filter: drop-shadow(0 0 6px rgba(255, 176, 32, 0.6));
}
.fb-plist__presence {
  width: 10px;
  height: 10px;
  margin: 0 5px;
  border-radius: 50%;
}
.fb-plist__presence.is-online {
  background: var(--fb-green);
  box-shadow: 0 0 8px rgba(34, 197, 94, 0.8);
}
.fb-plist__presence.is-offline {
  background: #5c5577;
}
.fb-plist__more {
  color: var(--fb-text-muted);
}
</style>
