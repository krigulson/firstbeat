<script setup lang="ts">
/**
 * Large-screen spectator layout (concept board "TV mode"). Renders ONLY public state —
 * spectators never receive private data, so hidden track info cannot appear here before reveal.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AUTO_DJ_ID, CRITERION_IDS, TIMING, type PublicCriterion } from '@firstbeat/shared'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AudioVisualizer from '@/design-system/components/AudioVisualizer.vue'
import CategoryPill from '@/design-system/components/CategoryPill.vue'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import CriteriaCards from '@/design-system/components/CriteriaCards.vue'
import EqualizerBars from '@/design-system/components/EqualizerBars.vue'
import FbWordmark from '@/design-system/components/FbWordmark.vue'
import LeaderboardList from '@/design-system/components/LeaderboardList.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import ProgressBar from '@/design-system/components/ProgressBar.vue'
import QrCode from '@/design-system/components/QrCode.vue'
import { useCountdown } from '@/composables/useServerClock'
import { joinUrl } from '@/lib/format'
import { CRITERION_ICONS, playerById } from '@/lib/game'
import { usePlaybackStore } from '@/stores/playback'
import { useRoomStore } from '@/stores/room'
import { useServerInfoStore } from '@/stores/server-info'
import { useFullscreen } from '@/composables/useFullscreen'
import { currentEffects, setEffects, type EffectsLevel } from '@/lib/effects'
import AudioUnlockCard from '../room/AudioUnlockCard.vue'
import ClipProgress from '../room/ClipProgress.vue'
import FinalResultsScreen from '../room/FinalResultsScreen.vue'
import RevealScreen from '../room/RevealScreen.vue'
import SuspendedScreen from '../room/SuspendedScreen.vue'
import ReactionLayer from '@/components/ReactionLayer.vue'
import { useSfxStore } from '@/stores/sfx'
import { useBgmStore } from '@/stores/bgm'

defineEmits<{ exit: [] }>()

const room = useRoomStore()
const playback = usePlaybackStore()
const { t } = useI18n()

const state = computed(() => room.publicState!)
const phase = computed(() => state.value.phase)
const round = computed(() => state.value.round)
const serverInfo = useServerInfoStore()
void serverInfo.load()
const url = computed(() => joinUrl(state.value.code, serverInfo.shareOrigin))
const fullscreen = useFullscreen()
const sfx = useSfxStore()
const bgm = useBgmStore()
const effects = ref<EffectsLevel>(currentEffects())
function toggleEffects(): void {
  effects.value = effects.value === 'lite' ? 'full' : 'lite'
  setEffects(effects.value)
}
const displayUrl = computed(() => url.value.replace(/^https?:\/\//, ''))
const dj = computed(() => playerById(state.value, round.value?.djId))
const autoDj = computed(() => round.value?.djId === AUTO_DJ_ID)
const answering = computed(() =>
  playerById(state.value, round.value?.answeringPlayerId ?? round.value?.activeBuzz?.playerId),
)
const { seconds: countdownSeconds } = useCountdown(
  () => (phase.value === 'COUNTDOWN' ? state.value.deadline : null),
  undefined,
  50,
)

/** Criteria to show on the right: the round's, or the room settings' in the lobby. */
const criteria = computed<PublicCriterion[]>(() => {
  if (round.value) return round.value.criteria
  const s = state.value.settings
  return CRITERION_IDS.filter((c) => s.criteria[c].enabled).map((c) => ({
    id: c,
    points: s.criteria[c].points,
    status: 'open' as const,
    awardedTo: null,
  }))
})
const categories = computed(() => round.value?.categoryIds ?? state.value.settings.categoryIds)
const latestAttempt = computed(() => {
  const list = round.value?.attempts ?? []
  return list[list.length - 1] ?? null
})
const isController = computed(
  () => room.isPlaybackController && state.value.settings.playbackMode === 'demo',
)
const needsSound = computed(
  () => isController.value && (!playback.audioUnlocked || playback.needsUnlock),
)
const fullBleed = computed(() => phase.value === 'GAME_COMPLETE' || phase.value === 'TRACK_REVEAL')
const playing = computed(() => round.value?.playback.status === 'playing')
</script>

<template>
  <div class="fb-tv" :data-phase="phase">
    <header class="fb-tv__top">
      <FbWordmark layout="inline" size="md" class="fb-tv__brand" />
      <div class="fb-tv__join">
        <AppIcon name="qr" :size="20" />
        <span>{{ t('tv.joinAt', { url: displayUrl }) }}</span>
      </div>
      <div class="fb-tv__round">
        <template v-if="round">
          <span class="fb-num">{{
            t('game.round', { n: round.number, total: state.totalRounds })
          }}</span>
          <ProgressBar
            :value="round.number / Math.max(1, state.totalRounds)"
            :label="t('game.round', { n: round.number, total: state.totalRounds })"
            :height="5"
          />
        </template>
        <span v-else>{{ t('phases.LOBBY') }}</span>
      </div>
    </header>

    <div v-if="needsSound" class="fb-tv__sound">
      <AudioUnlockCard size="lg" />
    </div>

    <div class="fb-tv__grid" :class="{ 'is-full': fullBleed }">
      <!-- Leaderboard -->
      <aside v-if="!fullBleed" class="fb-tv__board">
        <h2 class="fb-tv__h">{{ t('leaderboard.title') }}</h2>
        <LeaderboardList
          :players="state.players"
          :previous-ranks="state.previousRanks"
          :show-changes="phase === 'ROUND_COMPLETE'"
          :round-points="
            phase === 'ROUND_COMPLETE' ? (room.lastReveal?.reveal.roundPoints ?? null) : null
          "
          size="lg"
          :limit="8"
        />
      </aside>

      <!-- Center stage -->
      <main class="fb-tv__center" aria-live="polite">
        <template v-if="phase === 'LOBBY'">
          <div class="fb-tv__lobby">
            <QrCode :value="url" :size="260" :alt="t('lobby.qrAlt', { code: state.code })" />
            <div class="fb-tv__lobby-text">
              <p class="fb-tv__eyebrow">{{ t('tv.scanToJoin') }}</p>
              <p class="fb-tv__code fb-num">{{ state.code }}</p>
              <p class="fb-tv__url">{{ displayUrl }}</p>
              <p class="fb-tv__status">
                {{ state.players.length >= 2 ? t('tv.startsSoon') : t('tv.waitingForPlayers') }}
              </p>
            </div>
          </div>
          <ul class="fb-tv__avatars">
            <li v-for="p in state.players" :key="p.id">
              <PlayerAvatar :avatar="p.avatar" :size="72" :crown="p.isHost" :online="p.connected" />
              <span>{{ p.name }}</span>
            </li>
          </ul>
        </template>

        <template v-else-if="phase === 'DJ_SELECTION' || phase === 'TRACK_SELECTION'">
          <div class="fb-tv__focus">
            <p
              v-if="phase === 'DJ_SELECTION' && round"
              :key="`intro-${round.number}`"
              class="fb-tv__intro"
              data-testid="round-intro"
            >
              {{ t('tv.roundIntro', { n: round.number }) }}
            </p>
            <PlayerAvatar v-if="dj" :avatar="dj.avatar" :size="200" dj highlight />
            <p class="fb-tv__headline">
              {{
                autoDj
                  ? t('autoDj.picking')
                  : phase === 'DJ_SELECTION'
                    ? t('djAnnounce.other', { name: dj?.name ?? '' })
                    : t('tv.picking', { name: dj?.name ?? '' })
              }}
            </p>
            <CountdownRing
              v-if="phase === 'TRACK_SELECTION' && !round?.trackSelected"
              :deadline="state.deadline"
              :total-ms="state.settings.trackSelectionTimeSec * 1000"
              :size="96"
              :stroke="7"
            />
            <p v-else-if="round?.trackSelected" class="fb-tv__sub">{{ t('dj.trackSelected') }}</p>
          </div>
        </template>

        <template v-else-if="phase === 'COUNTDOWN'">
          <p class="fb-tv__count fb-num">
            {{ countdownSeconds > 0 ? countdownSeconds : t('game.countdownGo') }}
          </p>
        </template>

        <template
          v-else-if="phase === 'PREPARING_PLAYBACK' || phase === 'LISTENING' || phase === 'STEAL'"
        >
          <AudioVisualizer :size="460" :active="playing" />
          <p class="fb-tv__headline">
            {{
              phase === 'STEAL'
                ? t('game.stealTitle')
                : phase === 'PREPARING_PLAYBACK'
                  ? t('preparing.title')
                  : t('game.listen')
            }}
          </p>
          <ClipProgress v-if="phase !== 'PREPARING_PLAYBACK'" size="lg" />
        </template>

        <template v-else-if="phase === 'BUZZ_LOCKED' || phase === 'ANSWERING'">
          <div
            v-if="phase === 'BUZZ_LOCKED'"
            :key="`flash-${round?.activeBuzz?.acceptedAt ?? 0}`"
            class="fb-tv__flash"
            aria-hidden="true"
          >
            ⚡
          </div>
          <div class="fb-tv__focus">
            <PlayerAvatar v-if="answering" :avatar="answering.avatar" :size="220" highlight />
            <p class="fb-tv__headline">
              {{
                phase === 'BUZZ_LOCKED'
                  ? t('game.buzzLocked', { name: answering?.name ?? '' })
                  : state.settings.answerStyle === 'aloud'
                    ? t('game.waitingForAloud', { name: answering?.name ?? '' })
                    : t('tv.answering', { name: answering?.name ?? '' })
              }}
            </p>
            <p v-if="phase === 'BUZZ_LOCKED' && round?.activeBuzz" class="fb-tv__sub fb-num">
              {{ t('game.reaction', { ms: round.activeBuzz.reactionMs }) }}
            </p>
            <CountdownRing
              v-if="phase === 'ANSWERING'"
              :deadline="state.deadline"
              :total-ms="state.settings.answerTimeSec * 1000"
              :size="96"
              :stroke="7"
            />
          </div>
        </template>

        <template v-else-if="phase === 'ANSWER_VALIDATION'">
          <div class="fb-tv__focus">
            <PlayerAvatar v-if="answering" :avatar="answering.avatar" :size="140" />
            <p v-if="!latestAttempt || latestAttempt.pendingReview" class="fb-tv__headline">
              {{
                latestAttempt?.pendingReview
                  ? t('validation.waitingForDj')
                  : t('validation.checking')
              }}
            </p>
            <template v-else>
              <p class="fb-tv__headline" :class="latestAttempt.points > 0 ? 'is-good' : 'is-bad'">
                {{
                  latestAttempt.points > 0
                    ? t('dj.pointsEarned', { n: latestAttempt.points }, latestAttempt.points)
                    : t('validation.incorrect')
                }}
              </p>
              <ul class="fb-tv__verdicts">
                <template v-for="c in CRITERION_IDS" :key="c">
                  <li v-if="latestAttempt.verdicts[c]" :class="`is-${latestAttempt.verdicts[c]}`">
                    <AppIcon :name="CRITERION_ICONS[c]" :size="26" />
                    {{ t(`criteria.${c}`) }}
                    <AppIcon
                      :name="latestAttempt.verdicts[c] === 'correct' ? 'check' : 'x'"
                      :size="26"
                    />
                  </li>
                </template>
              </ul>
            </template>
          </div>
        </template>

        <template v-else-if="phase === 'TRACK_REVEAL'">
          <RevealScreen size="lg" class="fb-tv__reveal" />
        </template>

        <template v-else-if="phase === 'ROUND_COMPLETE'">
          <div class="fb-tv__focus">
            <AppIcon name="trophy" :size="90" class="fb-tv__trophy" />
            <p class="fb-tv__headline">{{ t('roundComplete.title', { n: round?.number ?? 0 }) }}</p>
            <CountdownRing
              :deadline="state.deadline"
              :total-ms="TIMING.roundCompleteMs"
              :size="72"
              :urgent-at="0"
            />
          </div>
        </template>

        <template v-else-if="phase === 'GAME_COMPLETE'">
          <FinalResultsScreen size="lg" readonly />
        </template>

        <template v-else-if="phase === 'PAUSED' || phase === 'RECOVERING'">
          <SuspendedScreen readonly />
        </template>
      </main>

      <!-- Category + criteria -->
      <aside v-if="!fullBleed" class="fb-tv__side">
        <CategoryPill :categories="categories" size="xl" />
        <CriteriaCards :criteria="criteria" :players="state.players" size="lg" />
        <p v-if="isController && !needsSound" class="fb-tv__ctrl">
          <AppIcon name="volume" :size="18" />
          {{ t('tv.soundDevice') }}
        </p>
        <p v-if="isController" class="fb-tv__demo">{{ t('audio.demoLabel') }}</p>
      </aside>
    </div>

    <EqualizerBars class="fb-tv__eq" :count="64" :active="playing" />
    <div class="fb-tv__corner">
      <button
        type="button"
        class="fb-tv__exit"
        :class="{ 'fb-tv__exit--attention': sfx.enabled && sfx.needsUnlock }"
        data-testid="tv-sfx"
        @click="sfx.enabled && sfx.needsUnlock ? sfx.unlock() : sfx.setEnabled(!sfx.enabled)"
      >
        <AppIcon :name="sfx.enabled ? 'volume' : 'volume-x'" :size="16" />
        {{ sfx.enabled ? (sfx.needsUnlock ? t('sfx.tvUnlock') : t('sfx.tvOn')) : t('sfx.tvOff') }}
      </button>
      <button
        type="button"
        class="fb-tv__exit"
        :class="{ 'fb-tv__exit--attention': bgm.needsUnlock }"
        data-testid="tv-bgm"
        :data-playing="bgm.playing ? 'true' : 'false'"
        @click="bgm.needsUnlock ? bgm.start() : bgm.cycleLevel()"
      >
        <AppIcon :name="bgm.level === 0 ? 'volume-x' : 'music'" :size="16" />
        {{ bgm.needsUnlock ? t('bgm.unlock') : t(`bgm.level${bgm.level}`) }}
      </button>
      <button type="button" class="fb-tv__exit" data-testid="tv-effects" @click="toggleEffects">
        <AppIcon name="sparkles" :size="16" />
        {{ effects === 'lite' ? t('tv.effectsLite') : t('tv.effectsFull') }}
      </button>
      <button
        v-if="fullscreen.supported"
        type="button"
        class="fb-tv__exit"
        data-testid="tv-fullscreen"
        @click="fullscreen.toggle()"
      >
        <AppIcon :name="fullscreen.active.value ? 'x' : 'tv'" :size="16" />
        {{ fullscreen.active.value ? t('tv.exitFullscreen') : t('tv.fullscreen') }}
      </button>
      <button type="button" class="fb-tv__exit" @click="$emit('exit')">
        <AppIcon name="logout" :size="16" />
        {{ t('tv.exit') }}
      </button>
    </div>
    <ReactionLayer size="tv" />
  </div>
</template>

<style scoped>
.fb-tv {
  position: relative;
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: clamp(16px, 2.2vh, 32px);
  padding: clamp(20px, 3.5vh, 56px) clamp(24px, 3.5vw, 72px) 0;
  overflow: hidden;
  font-size: clamp(16px, 1.15vw, 28px);
  background:
    radial-gradient(60% 60% at 50% 40%, rgba(123, 92, 255, 0.28), transparent 70%),
    radial-gradient(40% 50% at 50% 100%, rgba(255, 79, 219, 0.18), transparent 70%);
}
.fb-tv__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}
.fb-tv__brand :deep(.fb-wordmark__text) {
  font-size: clamp(1.4rem, 1.8vw, 3rem);
}
.fb-tv__join {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 18px;
  border-radius: 999px;
  border: 1px solid var(--fb-border);
  background: rgba(20, 15, 36, 0.6);
  color: var(--fb-text-muted);
}
.fb-tv__round {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  min-width: 180px;
  font-size: 1.4em;
  font-weight: 600;
}
.fb-tv__round :deep(.fb-progress) {
  width: 180px;
}
.fb-tv__grid {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(260px, 24%) 1fr minmax(260px, 24%);
  gap: clamp(20px, 2.5vw, 56px);
  align-items: start;
}
.fb-tv__grid.is-full {
  grid-template-columns: 1fr;
}
.fb-tv__board,
.fb-tv__side {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.fb-tv__board {
  padding: 22px 22px 12px;
  border-radius: var(--fb-radius-lg);
  border: 1px solid var(--fb-border);
  background: linear-gradient(180deg, rgba(31, 24, 56, 0.85), rgba(22, 17, 40, 0.85));
  box-shadow: var(--fb-shadow-card);
}
.fb-tv__h {
  font-size: 1.4em;
  font-weight: 600;
}
.fb-tv__side {
  align-items: stretch;
}
.fb-tv__side :deep(.fb-catpill) {
  align-self: flex-end;
}
.fb-tv__center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(18px, 3vh, 40px);
  min-height: 60vh;
  text-align: center;
}
.fb-tv__headline {
  font-family: var(--fb-font-display);
  font-size: clamp(2rem, 2.8vw, 5rem);
  font-weight: 700;
  line-height: 1.1;
}
.fb-tv__headline.is-good {
  color: var(--fb-gold);
  text-shadow: 0 0 30px rgba(255, 176, 32, 0.5);
}
.fb-tv__headline.is-bad {
  color: var(--fb-red);
}
.fb-tv__sub {
  color: var(--fb-text-muted);
  font-size: 1.3em;
}
.fb-tv__focus {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 24px;
}
.fb-tv__count {
  font-family: var(--fb-font-display);
  font-size: clamp(8rem, 16vw, 22rem);
  font-weight: 700;
  line-height: 1;
  color: #fff;
  text-shadow:
    0 0 40px rgba(168, 85, 247, 0.85),
    0 0 90px rgba(255, 79, 219, 0.45);
}
.fb-tv__lobby {
  display: flex;
  align-items: center;
  gap: 48px;
}
.fb-tv__lobby-text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  text-align: left;
}
.fb-tv__eyebrow {
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: var(--fb-text-muted);
  font-weight: 700;
}
.fb-tv__code {
  font-family: var(--fb-font-display);
  font-size: clamp(4rem, 6vw, 9rem);
  font-weight: 700;
  letter-spacing: 0.14em;
  line-height: 1;
}
.fb-tv__url {
  font-size: 1.3em;
  color: var(--fb-cyan);
}
.fb-tv__status {
  margin-top: 10px;
  color: var(--fb-text-muted);
}
.fb-tv__avatars {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 24px;
}
.fb-tv__avatars li {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  font-weight: 600;
  animation: fb-pop-in 0.5s var(--fb-ease-spring) both;
}
.fb-tv__verdicts {
  display: flex;
  gap: 16px;
}
.fb-tv__verdicts li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 22px;
  border-radius: var(--fb-radius-md);
  border: 1px solid var(--fb-border);
  font-size: 1.3em;
  font-weight: 600;
}
.fb-tv__verdicts li.is-correct {
  border-color: rgba(34, 197, 94, 0.6);
  background: rgba(34, 197, 94, 0.14);
  color: #7ff0a8;
}
.fb-tv__verdicts li.is-incorrect {
  border-color: rgba(255, 77, 106, 0.6);
  background: rgba(255, 77, 106, 0.14);
  color: #ff9cae;
}
.fb-tv__trophy {
  color: var(--fb-gold);
  filter: drop-shadow(0 0 24px rgba(255, 176, 32, 0.6));
}
.fb-tv__reveal {
  width: min(1560px, 100%);
}
.fb-tv__ctrl {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #7ff0a8;
  font-weight: 600;
}
.fb-tv__demo {
  font-size: 0.8em;
  color: var(--fb-text-muted);
}
.fb-tv__sound {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  padding: 40px;
  background: rgba(8, 5, 16, 0.78);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}
.fb-tv__sound > * {
  max-width: 640px;
}
.fb-tv__eq {
  height: clamp(60px, 10vh, 140px);
  margin-top: auto;
}
.fb-tv__corner {
  position: absolute;
  right: 16px;
  bottom: 12px;
  display: flex;
  gap: 4px;
}
.fb-tv__exit {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--fb-text-faint);
  font-size: 0.8rem;
  opacity: 0.6;
}
.fb-tv__intro {
  margin: 0 0 8px;
  font-family: var(--fb-font-display);
  font-size: 4.5rem;
  font-weight: 800;
  letter-spacing: 0.04em;
  background: linear-gradient(90deg, #ff4fdb, #7b5cff, #00e5ff);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: fb-tv-intro 0.9s var(--fb-ease-spring) both;
}
@keyframes fb-tv-intro {
  from {
    opacity: 0;
    transform: scale(1.6);
    letter-spacing: 0.4em;
  }
  to {
    opacity: 1;
    transform: scale(1);
    letter-spacing: 0.04em;
  }
}
.fb-tv__flash {
  position: fixed;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22rem;
  pointer-events: none;
  background: radial-gradient(
    circle,
    rgba(255, 220, 90, 0.45),
    rgba(255, 79, 219, 0.15) 45%,
    transparent 70%
  );
  animation: fb-tv-flash 0.9s ease-out forwards;
}
@keyframes fb-tv-flash {
  0% {
    opacity: 0;
    transform: scale(0.6);
  }
  15% {
    opacity: 1;
    transform: scale(1.05);
  }
  100% {
    opacity: 0;
    transform: scale(1.4);
  }
}
:global(.fb-lite) .fb-tv__flash {
  animation-duration: 0.5s;
  background: none;
}
@media (prefers-reduced-motion: reduce) {
  .fb-tv__flash,
  .fb-tv__intro {
    animation: none;
  }
  .fb-tv__flash {
    display: none;
  }
}
.fb-tv__exit--attention {
  color: var(--fb-gold);
  opacity: 1;
  border: 1px solid rgba(255, 200, 80, 0.5);
}
.fb-tv__exit:hover,
.fb-tv__exit:focus-visible {
  opacity: 1;
}
</style>
