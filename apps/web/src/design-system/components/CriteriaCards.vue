<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { PublicCriterion, PublicPlayer } from '@firstbeat/shared'
import { CRITERION_ICONS } from '@/lib/game'
import AppIcon from './AppIcon.vue'
import PlayerAvatar from './PlayerAvatar.vue'

const props = withDefaults(
  defineProps<{
    criteria: readonly PublicCriterion[]
    players?: readonly PublicPlayer[]
    size?: 'md' | 'lg'
    layout?: 'column' | 'row'
  }>(),
  { players: () => [], size: 'md', layout: 'column' },
)

const { t } = useI18n()

function awardee(id: string | null): PublicPlayer | null {
  return id ? (props.players.find((p) => p.id === id) ?? null) : null
}
</script>

<template>
  <ul class="fb-crit" :class="[`fb-crit--${size}`, `fb-crit--${layout}`]">
    <li v-for="c in criteria" :key="c.id" class="fb-crit__card" :class="`is-${c.status}`">
      <AppIcon class="fb-crit__icon" :name="CRITERION_ICONS[c.id]" :size="size === 'lg' ? 26 : 20" />
      <span class="fb-crit__label">{{ t(`criteria.${c.id}`) }}</span>
      <template v-if="c.status === 'awarded' && awardee(c.awardedTo)">
        <PlayerAvatar :avatar="awardee(c.awardedTo)!.avatar" :size="size === 'lg' ? 32 : 24" :label="awardee(c.awardedTo)!.name" />
        <AppIcon class="fb-crit__check" name="check" :size="size === 'lg' ? 22 : 18" />
      </template>
      <AppIcon v-else-if="c.status === 'closed'" class="fb-crit__lock" name="lock" :size="16" />
      <span class="fb-crit__points fb-num">{{ t('common.pointsShort', { n: c.points }) }}</span>
    </li>
  </ul>
</template>

<style scoped>
.fb-crit {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fb-crit--row {
  flex-direction: row;
  flex-wrap: wrap;
  justify-content: center;
}
.fb-crit__card {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 8px 16px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: linear-gradient(180deg, rgba(46, 36, 80, 0.6), rgba(36, 28, 61, 0.55));
  transition:
    background-color var(--fb-dur) ease,
    border-color var(--fb-dur) ease,
    opacity var(--fb-dur) ease;
}
.fb-crit--row .fb-crit__card {
  min-width: 140px;
}
.fb-crit--lg .fb-crit__card {
  min-height: 72px;
  padding: 12px 22px;
  font-size: 1.25rem;
  border-radius: var(--fb-radius-md);
}
.fb-crit__label {
  flex: 1;
  font-weight: 500;
}
.fb-crit__points {
  font-family: var(--fb-font-display);
  font-weight: 700;
  color: var(--fb-gold);
  text-shadow: 0 0 12px rgba(255, 176, 32, 0.35);
}
.fb-crit--lg .fb-crit__points {
  font-size: 1.5rem;
}
.fb-crit__card.is-awarded {
  border-color: rgba(34, 197, 94, 0.55);
  background: linear-gradient(180deg, rgba(20, 70, 45, 0.55), rgba(27, 21, 48, 0.6));
}
.fb-crit__card.is-awarded .fb-crit__points {
  color: #7ff0a8;
  text-shadow: none;
  text-decoration: line-through;
  text-decoration-thickness: 2px;
  opacity: 0.8;
}
.fb-crit__check {
  color: var(--fb-green);
}
.fb-crit__card.is-closed {
  opacity: 0.45;
}
.fb-crit__card.is-closed .fb-crit__points {
  text-decoration: line-through;
  color: var(--fb-text-muted);
  text-shadow: none;
}
.fb-crit__lock {
  color: var(--fb-text-muted);
}
</style>
