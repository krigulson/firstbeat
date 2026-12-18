<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PublicPlayer } from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import AppCard from '@/design-system/components/AppCard.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import LeaderboardList from '@/design-system/components/LeaderboardList.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { celebrate } from '@/design-system/effects'
import type { IconName } from '@/design-system/icons'
import { formatMs, formatPercent } from '@/lib/format'
import { playerById, rankPlayers } from '@/lib/game'
import { useRoomStore } from '@/stores/room'
import { useSpotifyStore } from '@/stores/spotify'

const props = withDefaults(defineProps<{ size?: 'md' | 'lg'; readonly?: boolean }>(), {
  size: 'md',
  readonly: false,
})
defineEmits<{ leave: [] }>()

const room = useRoomStore()
const spotify = useSpotifyStore()
/** The game's songs (public after the game), and saving them as a Spotify playlist (host, D-024). */
const songs = computed(() => room.publicState?.results?.songs ?? [])
const canSavePlaylist = computed(
  () =>
    room.isHost &&
    !props.readonly &&
    spotify.status?.gameplayEnabled === true &&
    spotify.status.connected,
)
const { t } = useI18n()
const busy = ref<'again' | 'lobby' | null>(null)

const state = computed(() => room.publicState!)
const results = computed(() => state.value.results)
const ranking = computed(() => {
  const r = results.value?.ranking
  if (r?.length) {
    return r
      .map((x) => ({ rank: x.rank, score: x.score, player: playerById(state.value, x.playerId) }))
      .filter((x): x is { rank: number; score: number; player: PublicPlayer } => x.player != null)
  }
  return rankPlayers(state.value.players).map((r) => ({
    rank: r.rank,
    score: r.player.score,
    player: r.player,
  }))
})
const winners = computed(() => ranking.value.filter((r) => r.rank === 1))
const podium = computed(() => {
  const [first, second, third] = ranking.value
  return [second, first, third]
    .filter((x) => x != null)
    .map((x) => ({ ...x!, place: x === first ? 1 : x === second ? 2 : 3 }))
})
const headline = computed(() => {
  if (winners.value.length > 1) return t('results.tie')
  const w = winners.value[0]?.player
  if (!w) return t('results.title')
  return w.id === room.participantId ? t('results.youWin') : t('results.winnerIs', { name: w.name })
})

const highlights = computed(() => {
  const h = results.value?.highlights
  if (!h) return []
  const out: Array<{ icon: IconName; label: string; name: string; value: string }> = []
  const name = (id: string) => playerById(state.value, id)?.name ?? '—'
  if (h.fastestCorrect)
    out.push({
      icon: 'bolt',
      label: t('results.fastest'),
      name: name(h.fastestCorrect.playerId),
      value: formatMs(h.fastestCorrect.ms),
    })
  if (h.mostCorrect)
    out.push({
      icon: 'check-circle',
      label: t('results.mostCorrect'),
      name: name(h.mostCorrect.playerId),
      value: t('results.correctCount', { n: h.mostCorrect.count }, h.mostCorrect.count),
    })
  if (h.longestStreak)
    out.push({
      icon: 'flame',
      label: t('results.longestStreak'),
      name: name(h.longestStreak.playerId),
      value: t('results.streakRounds', { n: h.longestStreak.length }, h.longestStreak.length),
    })
  if (h.bestAccuracy)
    out.push({
      icon: 'target',
      label: t('results.bestAccuracy'),
      name: name(h.bestAccuracy.playerId),
      value: formatPercent(h.bestAccuracy.accuracy),
    })
  return out
})

onMounted(() => {
  celebrate('winner')
  // The host may save the songs to Spotify: know whether the account is connected.
  if (room.isHost && !props.readonly) void spotify.refresh()
})

async function playAgain(): Promise<void> {
  busy.value = 'again'
  try {
    await room.actions.playAgain()
  } finally {
    busy.value = null
  }
}

async function toLobby(): Promise<void> {
  busy.value = 'lobby'
  try {
    await room.actions.returnToLobby()
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <section class="fb-final" :class="`fb-final--${size}`">
    <header class="fb-final__head">
      <AppIcon class="fb-final__trophy" name="trophy" :size="size === 'lg' ? 72 : 48" />
      <h1 class="fb-final__title">{{ headline }}</h1>
      <p v-if="results" class="fb-final__sub">
        {{ t('results.roundsPlayed', { n: results.roundsPlayed }, results.roundsPlayed) }}
      </p>
    </header>

    <ol class="fb-final__podium" :aria-label="t('results.podium')">
      <li v-for="p in podium" :key="p.player.id" class="fb-final__step" :class="`is-${p.place}`">
        <PlayerAvatar
          :avatar="p.player.avatar"
          :size="p.place === 1 ? (size === 'lg' ? 110 : 76) : size === 'lg' ? 84 : 58"
          :crown="p.rank === 1 && p.score > 0"
        />
        <span class="fb-final__pname">{{ p.player.name }}</span>
        <span class="fb-final__pscore fb-num">{{ t('common.pointsShort', { n: p.score }) }}</span>
        <span class="fb-final__block" aria-hidden="true">{{ p.rank }}</span>
        <span class="fb-sr-only">{{ t('common.rank', { n: p.rank }) }}</span>
      </li>
    </ol>

    <div class="fb-final__cols">
      <AppCard v-if="highlights.length" padding="md">
        <h2 class="fb-final__h">{{ t('results.highlights') }}</h2>
        <ul class="fb-final__hl">
          <li v-for="h in highlights" :key="h.label">
            <span class="fb-final__hl-icon"><AppIcon :name="h.icon" :size="18" /></span>
            <span class="fb-final__hl-text">
              <span class="fb-final__hl-label">{{ h.label }}</span>
              <span class="fb-final__hl-name">{{ h.name }}</span>
            </span>
            <span class="fb-final__hl-value fb-num">{{ h.value }}</span>
          </li>
        </ul>
      </AppCard>

      <AppCard v-if="songs.length" padding="md" data-testid="game-songs">
        <h2 class="fb-final__h">{{ t('results.songs') }}</h2>
        <ol class="fb-final__songs">
          <li v-for="(s, i) in songs" :key="i">
            <span class="fb-final__song-title">{{ s.title }}</span>
            <span class="fb-final__song-meta"
              >{{ s.artists.join(', ')
              }}<template v-if="s.year != null"> · {{ s.year }}</template></span
            >
          </li>
        </ol>
        <template v-if="canSavePlaylist">
          <a
            v-if="spotify.gamePlaylist?.status === 'ok'"
            class="fb-final__saved"
            :href="spotify.gamePlaylist.url"
            target="_blank"
            rel="noopener noreferrer"
          >
            ✅ {{ t('results.playlistSaved', { n: spotify.gamePlaylist.added }) }}
          </a>
          <template v-else>
            <AppButton
              variant="secondary"
              block
              icon="music"
              :loading="spotify.gamePlaylistSaving"
              @click="spotify.saveGamePlaylist()"
            >
              {{ t('results.savePlaylist') }}
            </AppButton>
            <p
              v-if="spotify.gamePlaylist"
              class="fb-final__hint"
              role="alert"
            >
              {{ t(`results.playlistError.${spotify.gamePlaylist.status}`) }}
            </p>
          </template>
        </template>
      </AppCard>

      <AppCard padding="md">
        <h2 class="fb-final__h">{{ t('results.rankings') }}</h2>
        <LeaderboardList
          :players="state.players"
          :me-id="room.participantId"
          :size="size === 'lg' ? 'lg' : 'md'"
        />
      </AppCard>
    </div>

    <div v-if="!readonly" class="fb-final__bar">
      <template v-if="room.isHost">
        <AppButton
          variant="primary"
          size="lg"
          block
          icon="refresh"
          :loading="busy === 'again'"
          @click="playAgain"
        >
          {{ t('results.playAgain') }}
        </AppButton>
        <AppButton
          variant="secondary"
          block
          icon="users"
          :loading="busy === 'lobby'"
          @click="toLobby"
        >
          {{ t('results.returnToLobby') }}
        </AppButton>
      </template>
      <p v-else class="fb-final__wait">{{ t('results.waitingForHost') }}</p>
      <AppButton variant="ghost" block icon="logout" @click="$emit('leave')">{{
        t('lobby.leave')
      }}</AppButton>
    </div>
  </section>
</template>

<style scoped>
.fb-final__songs {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0 0 12px;
  padding-left: 22px;
}
.fb-final__song-title {
  display: block;
  font-weight: 600;
}
.fb-final__song-meta {
  display: block;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-final__saved {
  display: block;
  font-weight: 600;
}
.fb-final__hint {
  margin-top: 6px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-final {
  display: flex;
  flex-direction: column;
  gap: 18px;
  flex: 1;
}
.fb-final__head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
}
.fb-final__trophy {
  color: var(--fb-gold);
  filter: drop-shadow(0 0 20px rgba(255, 176, 32, 0.6));
  animation: fb-pop-in 0.6s var(--fb-ease-spring) both;
}
.fb-final__title {
  font-size: 2rem;
}
.fb-final__sub {
  color: var(--fb-text-muted);
}
.fb-final__podium {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 10px;
}
.fb-final__step {
  flex: 1;
  max-width: 130px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  animation: fb-final-rise 0.8s var(--fb-ease-out) both;
}
.fb-final__step.is-1 {
  animation-delay: 0.45s;
}
.fb-final__step.is-2 {
  animation-delay: 0.2s;
}
.fb-final__pname {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.fb-final__pscore {
  font-family: var(--fb-font-display);
  font-weight: 700;
  color: var(--fb-gold);
}
.fb-final__block {
  display: grid;
  place-items: center;
  width: 100%;
  margin-top: 4px;
  border-radius: 12px 12px 4px 4px;
  font-family: var(--fb-font-display);
  font-size: 1.6rem;
  font-weight: 700;
  background: linear-gradient(180deg, rgba(123, 92, 255, 0.55), rgba(52, 38, 100, 0.6));
  border: 1px solid rgba(167, 139, 250, 0.4);
}
.is-1 .fb-final__block {
  height: 96px;
  background: linear-gradient(180deg, #ffd166, #c98a12);
  color: #2a1a00;
  box-shadow: var(--fb-glow-gold);
}
.is-2 .fb-final__block {
  height: 66px;
}
.is-3 .fb-final__block {
  height: 46px;
}
.fb-final__cols {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.fb-final__h {
  font-size: 1rem;
  margin-bottom: 10px;
}
.fb-final__hl {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fb-final__hl li {
  display: flex;
  align-items: center;
  gap: 12px;
}
.fb-final__hl-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: rgba(255, 176, 32, 0.15);
  color: var(--fb-gold);
}
.fb-final__hl-text {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.fb-final__hl-label {
  font-size: var(--fb-text-xs);
  color: var(--fb-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.fb-final__hl-name {
  font-weight: 600;
}
.fb-final__hl-value {
  font-family: var(--fb-font-display);
  font-weight: 700;
}
.fb-final__bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: auto;
}
.fb-final__wait {
  text-align: center;
  color: var(--fb-text-muted);
  padding: 12px;
}
.fb-final--lg .fb-final__cols {
  flex-direction: row;
}
.fb-final--lg .fb-final__cols > * {
  flex: 1;
}
.fb-final--lg .fb-final__title {
  font-size: 3rem;
}
.fb-final--lg .fb-final__step {
  max-width: 220px;
}
@keyframes fb-final-rise {
  from {
    opacity: 0;
    transform: translateY(40px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
