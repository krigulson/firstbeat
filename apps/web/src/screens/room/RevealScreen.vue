<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CRITERION_IDS } from '@firstbeat/shared'
import AppCard from '@/design-system/components/AppCard.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { playerById } from '@/lib/game'
import { useRoomStore } from '@/stores/room'
import AnswerVotes from './AnswerVotes.vue'
import ManualPlaybackPanel from './ManualPlaybackPanel.vue'
import TrackArt from './TrackArt.vue'

const props = withDefaults(defineProps<{ size?: 'md' | 'lg' }>(), { size: 'md' })

const room = useRoomStore()
const { t } = useI18n()
const reveal = computed(() => room.round?.reveal ?? null)
const track = computed(() => reveal.value?.track ?? null)
const nextDj = computed(() => playerById(room.publicState, reveal.value?.nextDjId))
/** "Did you know?": the Wikipedia fact, else a sentence from the release year. */
const fact = computed(() => {
  const r = reveal.value
  if (!r) return null
  if (r.fact) return { text: r.fact.text, source: r.fact.source }
  const year = r.track.year
  if (year == null) return null
  const ago = new Date().getFullYear() - year
  const key = r.track.yearReliability === 'reliable' ? 'reveal.factYear' : 'reveal.factYearApprox'
  return {
    text: ago > 0 ? t(key, { year, n: ago }, ago) : t('reveal.factThisYear', { year }),
    source: null,
  }
})
// On the TV the vote cards need room: a smaller cover while votes are shown.
const artSize = computed(() => (props.size === 'lg' ? 240 : 168))
const isManualDj = computed(() => room.publicState?.settings.playbackMode === 'manual' && room.isDj)
const scorers = computed(() =>
  Object.entries(reveal.value?.roundPoints ?? {})
    .filter(([, p]) => p !== 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id, points]) => ({ player: playerById(room.publicState, id), points }))
    .filter((x) => x.player),
)
const attempts = computed(() =>
  (reveal.value?.attempts ?? []).map((a) => ({
    ...a,
    player: playerById(room.publicState, a.playerId),
    texts: CRITERION_IDS.filter((c) => a.answer[c]).map((c) => ({
      c,
      text: a.answer[c]!,
      verdict: a.verdicts[c] ?? null,
    })),
  })),
)
</script>

<template>
  <section v-if="reveal && track" class="fb-reveal" :class="`fb-reveal--${size}`">
    <ManualPlaybackPanel v-if="isManualDj && size === 'md'" compact />
    <div class="fb-reveal__cols">
      <div class="fb-reveal__main">
        <div class="fb-reveal__hero">
          <p class="fb-eyebrow">{{ t('reveal.title') }}</p>
          <div class="fb-reveal__art">
            <TrackArt
              :url="track.artworkUrl"
              :seed="track.title + track.artists.join()"
              :size="artSize"
              :alt="t('reveal.artworkAlt')"
            />
          </div>
          <h1 class="fb-reveal__song">{{ track.title }}</h1>
          <p class="fb-reveal__artist">{{ track.artists.join(', ') }}</p>
          <p class="fb-reveal__year">
            <span v-if="track.year != null" class="fb-num">{{ track.year }}</span>
            <span v-else>{{ t('reveal.unknownYear') }}</span>
            <AppPill
              v-if="track.year != null && track.yearReliability !== 'reliable'"
              tone="gold"
              size="sm"
            >
              {{ t('reveal.approximateYear') }}
            </AppPill>
          </p>
          <a
            v-if="track.attribution"
            class="fb-reveal__attr"
            :href="track.attribution.url"
            target="_blank"
            rel="noopener noreferrer"
          >
            {{ track.attribution.label }}
          </a>
          <p class="fb-reveal__reason">{{ t(`reveal.endReason.${reveal.endReason}`) }}</p>
        </div>

        <aside v-if="fact" class="fb-reveal__fact" data-testid="reveal-fact">
          <span class="fb-reveal__fact-icon" aria-hidden="true">💡</span>
          <div>
            <p class="fb-reveal__fact-title">{{ t('reveal.didYouKnow') }}</p>
            <p class="fb-reveal__fact-text">{{ fact.text }}</p>
            <a
              v-if="fact.source"
              class="fb-reveal__fact-src"
              :href="fact.source.url"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ fact.source.label }}
            </a>
          </div>
        </aside>
      </div>

      <div class="fb-reveal__side">
        <AnswerVotes
          :readonly="props.size === 'lg' || room.isSpectator"
          :wide="props.size === 'lg'"
        />

        <AppCard padding="md" class="fb-reveal__card">
          <h2 class="fb-reveal__h">{{ t('reveal.roundPoints') }}</h2>
          <ul v-if="scorers.length" class="fb-reveal__scorers">
            <li v-for="s in scorers" :key="s.player!.id">
              <PlayerAvatar :avatar="s.player!.avatar" :size="32" />
              <span class="fb-reveal__name">{{ s.player!.name }}</span>
              <span class="fb-reveal__pts fb-num" :class="{ 'is-neg': s.points < 0 }">
                {{ s.points > 0 ? '+' : '' }}{{ s.points }}p
              </span>
            </li>
          </ul>
          <p v-else class="fb-reveal__none">{{ t('reveal.nobodyScored') }}</p>
          <ul v-if="attempts.length" class="fb-reveal__attempts">
            <li v-for="(a, i) in attempts" :key="i">
              <span class="fb-reveal__attempt-name">{{ a.player?.name }}</span>
              <span
                v-for="x in a.texts"
                :key="x.c"
                class="fb-reveal__attempt"
                :class="`is-${x.verdict}`"
              >
                <AppIcon :name="x.verdict === 'correct' ? 'check' : 'x'" :size="14" />{{ x.text }}
              </span>
            </li>
          </ul>
        </AppCard>

        <div v-if="nextDj" class="fb-reveal__next">
          <PlayerAvatar :avatar="nextDj.avatar" :size="36" dj />
          <span>{{
            nextDj.id === room.participantId
              ? t('reveal.nextDjYou')
              : t('reveal.nextDj', { name: nextDj.name })
          }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.fb-reveal {
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
}
.fb-reveal__hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
}
.fb-reveal__art {
  margin: 8px 0 6px;
  animation: fb-reveal-flip 0.8s var(--fb-ease-out) both;
  filter: drop-shadow(0 0 30px rgba(123, 92, 255, 0.45));
}
.fb-reveal__song {
  font-size: 1.9rem;
  animation: fb-reveal-blur 0.7s 0.25s var(--fb-ease-out) both;
}
.fb-reveal__artist {
  font-size: 1.15rem;
  color: var(--fb-text-muted);
  animation: fb-reveal-blur 0.7s 0.35s var(--fb-ease-out) both;
}
.fb-reveal__year {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--fb-font-display);
  font-weight: 700;
  font-size: 1.2rem;
  color: var(--fb-gold);
}
.fb-reveal__attr {
  font-size: var(--fb-text-xs);
}
.fb-reveal__reason {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-reveal__cols,
.fb-reveal__main,
.fb-reveal__side {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
/* TV: song and fact on the left, votes / points / next DJ on the right. */
.fb-reveal--lg .fb-reveal__cols {
  flex-direction: row;
  align-items: flex-start;
  gap: 40px;
}
.fb-reveal--lg .fb-reveal__main,
.fb-reveal--lg .fb-reveal__side {
  flex: 1 1 0;
  min-width: 0;
}
.fb-reveal__fact {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 12px 14px;
  border-radius: var(--fb-radius-md);
  border: 1px solid rgba(255, 200, 80, 0.3);
  background: rgba(255, 200, 80, 0.07);
  animation: fb-reveal-blur 0.7s 0.5s var(--fb-ease-out) both;
}
.fb-reveal__fact-icon {
  font-size: 1.4rem;
  line-height: 1.2;
}
.fb-reveal__fact-title {
  font-size: var(--fb-text-xs);
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--fb-gold);
}
.fb-reveal__fact-text {
  margin-top: 2px;
  line-height: 1.4;
}
.fb-reveal__fact-src {
  font-size: var(--fb-text-xs);
}
.fb-reveal--lg .fb-reveal__fact {
  font-size: 1.15rem;
}
.fb-reveal__h {
  font-size: 1rem;
  margin-bottom: 8px;
}
.fb-reveal__scorers {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.fb-reveal__scorers li {
  display: flex;
  align-items: center;
  gap: 10px;
}
.fb-reveal__name {
  flex: 1;
  font-weight: 500;
}
.fb-reveal__pts {
  font-family: var(--fb-font-display);
  font-weight: 700;
  color: var(--fb-green);
}
.fb-reveal__pts.is-neg {
  color: var(--fb-red);
}
.fb-reveal__none {
  color: var(--fb-text-muted);
}
.fb-reveal__attempts {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid rgba(167, 139, 250, 0.12);
  font-size: var(--fb-text-sm);
}
.fb-reveal__attempts li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.fb-reveal__attempt-name {
  font-weight: 600;
  margin-right: 4px;
}
.fb-reveal__attempt {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 77, 106, 0.14);
  color: #ff9cae;
}
.fb-reveal__attempt.is-correct {
  background: rgba(34, 197, 94, 0.14);
  color: #7ff0a8;
}
.fb-reveal__next {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 12px;
  border-radius: var(--fb-radius-md);
  border: 1px solid rgba(0, 229, 255, 0.35);
  background: rgba(0, 229, 255, 0.08);
  font-weight: 600;
}
.fb-reveal--lg .fb-reveal__song {
  font-size: 3rem;
}
.fb-reveal--lg .fb-reveal__artist {
  font-size: 1.6rem;
}
@keyframes fb-reveal-flip {
  from {
    opacity: 0;
    transform: perspective(600px) rotateY(80deg) scale(0.8);
  }
  to {
    opacity: 1;
    transform: perspective(600px) rotateY(0) scale(1);
  }
}
@keyframes fb-reveal-blur {
  from {
    opacity: 0;
    filter: blur(10px);
  }
  to {
    opacity: 1;
    filter: blur(0);
  }
}
</style>
