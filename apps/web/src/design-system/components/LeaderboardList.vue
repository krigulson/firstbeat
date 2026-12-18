<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PublicPlayer } from '@firstbeat/shared'
import { rankPlayers } from '@/lib/game'
import AnimatedNumber from './AnimatedNumber.vue'
import AppIcon from './AppIcon.vue'
import PlayerAvatar from './PlayerAvatar.vue'

const props = withDefaults(
  defineProps<{
    players: readonly PublicPlayer[]
    previousRanks?: Record<string, number>
    meId?: string | null
    /** Show ▲▼ rank changes relative to previousRanks. */
    showChanges?: boolean
    /** Points earned this round, shown as "+n". */
    roundPoints?: Record<string, number> | null
    limit?: number
    size?: 'sm' | 'md' | 'lg'
  }>(),
  {
    previousRanks: () => ({}),
    meId: null,
    showChanges: false,
    roundPoints: null,
    limit: 0,
    size: 'md',
  },
)

const { t } = useI18n()
const rows = computed(() => {
  const ranked = rankPlayers(props.players, props.previousRanks)
  return props.limit > 0 ? ranked.slice(0, props.limit) : ranked
})
const avatarSize = computed(() => ({ sm: 30, md: 36, lg: 44 })[props.size])
/** Nobody leads while everyone is still on 0 points (lobby / first round). */
const hasLeader = computed(() => props.players.some((p) => p.score > 0))
</script>

<template>
  <TransitionGroup tag="ol" name="fb-lb" class="fb-lb" :class="`fb-lb--${size}`">
    <li
      v-for="row in rows"
      :key="row.player.id"
      class="fb-lb__row"
      :class="{ 'is-me': row.player.id === meId, 'is-first': row.rank === 1 }"
    >
      <span class="fb-lb__rank fb-num">
        <AppIcon
          v-if="row.rank === 1 && hasLeader"
          class="fb-lb__crown"
          name="crown"
          :size="size === 'lg' ? 22 : 18"
          :label="t('common.rank', { n: 1 })"
        />
        <template v-else>{{ row.rank }}</template>
      </span>
      <PlayerAvatar
        :avatar="row.player.avatar"
        :size="avatarSize"
        :online="row.player.connected ? null : false"
        :dj="row.player.isDj"
      />
      <span class="fb-lb__name">
        {{ row.player.name }}
        <span v-if="row.player.id === meId" class="fb-sr-only">({{ t('leaderboard.you') }})</span>
      </span>
      <span
        v-if="(row.player.streak ?? 0) >= 2"
        class="fb-lb__streak fb-num"
        :aria-label="t('leaderboard.streak', { n: row.player.streak })"
        data-testid="streak"
        >🔥{{ row.player.streak }}</span
      >
      <span
        v-if="showChanges && row.rankChange !== 0"
        class="fb-lb__change"
        :class="row.rankChange > 0 ? 'is-up' : 'is-down'"
        :aria-label="
          row.rankChange > 0
            ? t('leaderboard.rankChangeUp', { n: row.rankChange })
            : t('leaderboard.rankChangeDown', { n: -row.rankChange })
        "
      >
        <AppIcon :name="row.rankChange > 0 ? 'caret-up' : 'caret-down'" :size="14" />{{
          Math.abs(row.rankChange)
        }}
      </span>
      <span
        v-if="roundPoints && (roundPoints[row.player.id] ?? 0) !== 0"
        class="fb-lb__delta fb-num"
      >
        {{ (roundPoints[row.player.id] ?? 0) > 0 ? '+' : '' }}{{ roundPoints[row.player.id] }}
      </span>
      <span class="fb-lb__score">
        <AnimatedNumber :value="row.player.score" suffix="p" />
      </span>
    </li>
  </TransitionGroup>
</template>

<style scoped>
.fb-lb {
  position: relative;
  display: flex;
  flex-direction: column;
}
.fb-lb__row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 6px 4px;
  border-top: 1px solid rgba(167, 139, 250, 0.1);
}
.fb-lb__row:first-child {
  border-top: 0;
}
.fb-lb__row.is-me {
  background: linear-gradient(90deg, rgba(123, 92, 255, 0.2), rgba(123, 92, 255, 0));
  border-radius: 10px;
}
.fb-lb__rank {
  width: 24px;
  display: grid;
  place-items: center;
  font-family: var(--fb-font-display);
  font-weight: 700;
  color: var(--fb-text);
}
.fb-lb__crown {
  color: var(--fb-gold);
  filter: drop-shadow(0 0 6px rgba(255, 176, 32, 0.6));
}
.fb-lb__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.fb-lb__streak {
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(255, 120, 40, 0.18);
  color: #ffb27a;
  font-size: 0.8rem;
  font-weight: 700;
  white-space: nowrap;
  animation: fb-pop-in 0.4s var(--fb-ease-spring) both;
}
.fb-lb--lg .fb-lb__streak {
  font-size: 1rem;
}
.fb-lb__change {
  display: inline-flex;
  align-items: center;
  font-size: 0.8rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.fb-lb__change.is-up {
  color: #5ee38f;
}
.fb-lb__change.is-down {
  color: #ff8399;
}
.fb-lb__delta {
  font-size: 0.85rem;
  font-weight: 700;
  color: #5ee38f;
}
.fb-lb__score {
  min-width: 48px;
  text-align: right;
  font-family: var(--fb-font-display);
  font-weight: 700;
}
.fb-lb--sm .fb-lb__row {
  min-height: 42px;
  gap: 10px;
  font-size: 0.92rem;
}
.fb-lb--lg .fb-lb__row {
  min-height: 64px;
  gap: 16px;
  font-size: 1.35rem;
}
.fb-lb--lg .fb-lb__rank {
  width: 30px;
}
.fb-lb--lg .fb-lb__score {
  min-width: 70px;
}

.fb-lb-move {
  transition: transform 0.6s var(--fb-ease-out);
}
.fb-lb-enter-active,
.fb-lb-leave-active {
  transition: opacity var(--fb-dur) ease;
}
.fb-lb-enter-from,
.fb-lb-leave-to {
  opacity: 0;
}
.fb-lb-leave-active {
  position: absolute;
  width: 100%;
}
</style>
