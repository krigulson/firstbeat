<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CRITERION_IDS, type CriterionId, type PendingReview } from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import AppCard from '@/design-system/components/AppCard.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { CRITERION_ICONS, playerById } from '@/lib/game'
import { useRoomStore } from '@/stores/room'
import ManualPlaybackPanel from './ManualPlaybackPanel.vue'

const room = useRoomStore()
const { t } = useI18n()

const reviews = computed<PendingReview[]>(() => room.privateState?.dj?.reviews ?? [])
const deciding = ref<string | null>(null)
const attempt = computed(() => {
  const all = room.round?.attempts ?? []
  const answering = room.round?.answeringPlayerId
  const mine = answering ? all.filter((a) => a.playerId === answering) : all
  return mine[mine.length - 1] ?? all[all.length - 1] ?? null
})
const player = computed(() => playerById(room.publicState, attempt.value?.playerId ?? room.round?.answeringPlayerId))
const isMe = computed(() => !!player.value && player.value.id === room.participantId)
const myAnswer = computed(() => (isMe.value ? (room.privateState?.myAttempts.at(-1)?.answer ?? null) : null))
const isManualDj = computed(() => room.publicState?.settings.playbackMode === 'manual' && room.isDj)

const verdictRows = computed(() => {
  const a = attempt.value
  if (!a) return []
  return CRITERION_IDS.filter((c): c is CriterionId => a.verdicts[c] != null).map((c) => {
    const verdict = a.verdicts[c]!
    const points = verdict === 'correct' ? (room.round?.criteria.find((x) => x.id === c)?.points ?? 0) : 0
    const awaitingVote = isMe.value && (room.privateState?.myAttempts.at(-1)?.awaitingVote ?? []).includes(c)
    return { id: c, verdict, points, text: myAnswer.value?.[c] ?? null, awaitingVote }
  })
})
const anyCorrect = computed(() => verdictRows.value.some((r) => r.verdict === 'correct'))

async function decide(review: PendingReview, accept: boolean): Promise<void> {
  deciding.value = review.reviewId
  try {
    await room.actions.review(review.reviewId, accept)
  } finally {
    deciding.value = null
  }
}

function reviewPlayer(id: string) {
  return playerById(room.publicState, id)
}
</script>

<template>
  <section class="fb-valid">
    <ManualPlaybackPanel v-if="isManualDj && reviews.length === 0" compact />

    <!-- DJ review of close answers -->
    <template v-if="reviews.length > 0">
      <AppCard v-for="r in reviews" :key="r.reviewId" tone="accent" padding="lg" class="fb-review">
        <div class="fb-review__head">
          <h2 class="fb-review__title">{{ t('validation.reviewTitle') }}</h2>
          <CountdownRing :deadline="r.deadline" :total-ms="20000" :size="44" :urgent-at="5" />
        </div>
        <p class="fb-review__who">
          <PlayerAvatar v-if="reviewPlayer(r.playerId)" :avatar="reviewPlayer(r.playerId)!.avatar" :size="28" />
          {{ t('validation.reviewBody', { name: reviewPlayer(r.playerId)?.name ?? '', criterion: t(`criteria.${r.criterion}`) }) }}
        </p>
        <dl class="fb-review__cmp">
          <div>
            <dt>{{ t('validation.submitted') }}</dt>
            <dd class="fb-review__submitted">“{{ r.submitted }}”</dd>
          </div>
          <div>
            <dt>{{ t('validation.expected') }}</dt>
            <dd class="fb-review__expected">{{ r.expected }}</dd>
          </div>
        </dl>
        <div class="fb-review__actions">
          <AppButton variant="danger" block icon="x" :disabled="deciding === r.reviewId" @click="decide(r, false)">
            {{ t('validation.reject') }}
          </AppButton>
          <AppButton variant="success" block icon="check" :loading="deciding === r.reviewId" @click="decide(r, true)">
            {{ t('validation.accept') }}
          </AppButton>
        </div>
      </AppCard>
    </template>

    <!-- Everyone else -->
    <template v-else>
      <div class="fb-valid__stage" aria-live="polite">
        <PlayerAvatar v-if="player" :avatar="player.avatar" :size="84" />
        <p class="fb-valid__who">{{ t('validation.resultFor', { name: player?.name ?? '' }) }}</p>

        <div v-if="!attempt || attempt.pendingReview" class="fb-valid__checking" role="status">
          <span class="fb-valid__spinner" aria-hidden="true" />
          <p>{{ attempt?.pendingReview ? t('validation.waitingForDj') : t('validation.checking') }}</p>
        </div>

        <template v-else>
          <p v-if="attempt.points > 0" class="fb-valid__points">{{ t('dj.pointsEarned', { n: attempt.points }, attempt.points) }}</p>
          <p v-else class="fb-valid__miss" :class="{ 'is-shake': !anyCorrect }">{{ t('validation.incorrect') }}</p>
        </template>
      </div>

      <AppCard v-if="attempt && !attempt.pendingReview && verdictRows.length" padding="none" class="fb-valid__list">
        <ul>
          <li v-for="row in verdictRows" :key="row.id" class="fb-valid__row" :class="`is-${row.verdict}`">
            <span class="fb-valid__pts fb-num">
              {{ row.verdict === 'correct' ? `+${row.points}p` : row.verdict === 'incorrect' ? '✗' : '–' }}
            </span>
            <AppIcon :name="CRITERION_ICONS[row.id]" :size="18" class="fb-valid__crit-icon" />
            <span class="fb-valid__label">
              {{ t(`criteria.${row.id}`) }}
              <span v-if="row.text" class="fb-valid__text">“{{ row.text }}”</span>
            </span>
            <span class="fb-valid__verdict">
              {{
                row.verdict === 'correct'
                  ? t('validation.correct')
                  : row.awaitingVote
                    ? t('validation.awaitingVote')
                    : row.verdict === 'incorrect'
                      ? t('validation.incorrect')
                      : t('validation.notAttempted')
              }}
            </span>
          </li>
          <li v-if="attempt.speedBonus > 0" class="fb-valid__row is-bonus">
            <span class="fb-valid__pts fb-num">+{{ attempt.speedBonus }}p</span>
            <AppIcon name="bolt" :size="18" class="fb-valid__crit-icon" />
            <span class="fb-valid__label">{{ t('validation.speedBonus', { n: attempt.speedBonus }) }}</span>
          </li>
          <li v-if="attempt.penalty > 0" class="fb-valid__row is-incorrect">
            <span class="fb-valid__pts fb-num">−{{ attempt.penalty }}p</span>
            <AppIcon name="minus" :size="18" class="fb-valid__crit-icon" />
            <span class="fb-valid__label">{{ t('validation.penalty', { n: attempt.penalty }) }}</span>
          </li>
        </ul>
      </AppCard>
    </template>
  </section>
</template>

<style scoped>
.fb-valid {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.fb-valid__stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
}
.fb-valid__who {
  color: var(--fb-text-muted);
}
.fb-valid__checking {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  font-size: 1.1rem;
}
.fb-valid__spinner {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 4px solid rgba(167, 139, 250, 0.25);
  border-top-color: var(--fb-magenta);
  animation: fb-spin 0.9s linear infinite;
}
.fb-valid__points {
  font-family: var(--fb-font-display);
  font-size: 2.6rem;
  font-weight: 700;
  color: var(--fb-gold);
  text-shadow: 0 0 24px rgba(255, 176, 32, 0.5);
  animation: fb-pop-in 0.5s var(--fb-ease-spring) both;
}
.fb-valid__miss {
  font-family: var(--fb-font-display);
  font-size: 2.4rem;
  font-weight: 700;
  color: var(--fb-red);
}
.fb-valid__miss.is-shake {
  animation: fb-shake 0.5s ease both;
}
.fb-valid__list ul {
  display: flex;
  flex-direction: column;
}
.fb-valid__row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 54px;
  padding: 8px 16px;
  border-top: 1px solid rgba(167, 139, 250, 0.1);
}
.fb-valid__row:first-child {
  border-top: 0;
}
.fb-valid__pts {
  min-width: 52px;
  font-family: var(--fb-font-display);
  font-weight: 700;
  font-size: 1.2rem;
}
.is-correct .fb-valid__pts,
.is-bonus .fb-valid__pts {
  color: var(--fb-green);
}
.is-incorrect .fb-valid__pts {
  color: var(--fb-red);
}
.is-not_attempted {
  opacity: 0.6;
}
.fb-valid__crit-icon {
  color: var(--fb-text-muted);
}
.fb-valid__label {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.fb-valid__text {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fb-valid__verdict {
  font-size: var(--fb-text-sm);
  font-weight: 600;
}
.is-correct .fb-valid__verdict {
  color: #7ff0a8;
}
.is-incorrect .fb-valid__verdict {
  color: #ff9cae;
}
.fb-review {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.fb-review__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.fb-review__title {
  font-size: 1.25rem;
}
.fb-review__who {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--fb-text-muted);
}
.fb-review__cmp {
  display: grid;
  gap: 10px;
  margin: 0;
}
.fb-review__cmp > div {
  padding: 12px 14px;
  border-radius: var(--fb-radius-sm);
  background: rgba(20, 15, 36, 0.7);
  border: 1px solid var(--fb-border);
}
.fb-review__cmp dt {
  font-size: var(--fb-text-xs);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--fb-text-muted);
}
.fb-review__cmp dd {
  margin: 4px 0 0;
  font-size: 1.2rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.fb-review__expected {
  color: #7ff0a8;
}
.fb-review__actions {
  display: flex;
  gap: 10px;
}
</style>
