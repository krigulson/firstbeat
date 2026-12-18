<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnswerVote, CriterionId } from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import AppCard from '@/design-system/components/AppCard.vue'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { playerById } from '@/lib/game'
import { useRoomStore } from '@/stores/room'

/** Players' votes on near-miss / disputed answers at the reveal (D-024). `readonly` on the TV. */
const props = withDefaults(defineProps<{ readonly?: boolean; wide?: boolean }>(), {
  readonly: false,
  wide: false,
})

const room = useRoomStore()
const { t } = useI18n()
const busy = ref<string | null>(null)

const votes = computed<AnswerVote[]>(() => room.round?.reveal?.votes ?? [])
const me = computed(() => (room.isSpectator ? null : room.participantId))
const deadline = computed(() => room.publicState?.deadline ?? null)
const reveal = computed(() => room.round?.reveal ?? null)

/** My own wrong answers I may still dispute, with the text I typed. */
const disputable = computed(() => {
  if (props.readonly) return []
  const attempts = reveal.value?.attempts ?? []
  return (room.privateState?.disputable ?? []).flatMap((d) => {
    const text = attempts.find((a) => a.attemptId === d.attemptId)?.answer[d.criterion]
    return text ? [{ ...d, text }] : []
  })
})

function canVote(v: AnswerVote): boolean {
  return !props.readonly && v.result === 'open' && me.value != null && v.playerId !== me.value
}
function myVote(v: AnswerVote): boolean | null {
  if (!me.value) return null
  if (v.yesBy.includes(me.value)) return true
  if (v.noBy.includes(me.value)) return false
  return null
}
function player(id: string) {
  return playerById(room.publicState, id)
}

async function vote(v: AnswerVote, accept: boolean): Promise<void> {
  busy.value = v.voteId
  try {
    await room.actions.voteAnswer(v.voteId, accept)
  } finally {
    busy.value = null
  }
}
async function dispute(attemptId: string, criterion: CriterionId): Promise<void> {
  busy.value = `${attemptId}:${criterion}`
  try {
    await room.actions.disputeAnswer(attemptId, criterion)
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div
    v-if="votes.length || disputable.length"
    class="fb-votes"
    :class="{ 'fb-votes--wide': wide }"
  >
    <AppCard
      v-for="v in votes"
      :key="v.voteId"
      :tone="v.result === 'open' ? 'accent' : 'default'"
      padding="md"
      class="fb-vote"
      :class="`is-${v.result}`"
      data-testid="answer-vote"
    >
      <div class="fb-vote__head">
        <PlayerAvatar v-if="player(v.playerId)" :avatar="player(v.playerId)!.avatar" :size="28" />
        <h3 class="fb-vote__title">
          {{
            v.kind === 'close'
              ? t('votes.closeTitle', { name: player(v.playerId)?.name ?? '' })
              : v.kind === 'aloud'
                ? t(`votes.aloud.${v.criterion}`, { name: player(v.playerId)?.name ?? '' })
                : t('votes.disputeTitle', { name: player(v.playerId)?.name ?? '' })
          }}
        </h3>
        <CountdownRing
          v-if="v.result === 'open'"
          :deadline="deadline"
          :total-ms="12000"
          :size="36"
          :urgent-at="3"
        />
      </div>
      <dl class="fb-vote__cmp">
        <div v-if="v.kind !== 'aloud'">
          <dt>{{ t('votes.answered', { criterion: t(`criteria.${v.criterion}`) }) }}</dt>
          <dd class="fb-vote__submitted">„{{ v.submitted }}“</dd>
        </div>
        <div>
          <dt>{{ t('votes.expected') }}</dt>
          <dd class="fb-vote__expected">{{ v.expected }}</dd>
        </div>
      </dl>

      <template v-if="v.result === 'open'">
        <div v-if="canVote(v)" class="fb-vote__actions">
          <AppButton
            :variant="myVote(v) === false ? 'danger' : 'secondary'"
            block
            icon="x"
            :disabled="busy === v.voteId"
            :aria-pressed="myVote(v) === false"
            @click="vote(v, false)"
          >
            {{ t('votes.no') }} · {{ v.noBy.length }}
          </AppButton>
          <AppButton
            :variant="myVote(v) === true ? 'success' : 'secondary'"
            block
            icon="check"
            :disabled="busy === v.voteId"
            :aria-pressed="myVote(v) === true"
            @click="vote(v, true)"
          >
            {{ t('votes.yes') }} · {{ v.yesBy.length }}
          </AppButton>
        </div>
        <p v-else class="fb-vote__tally">
          <span v-if="v.playerId === me">{{ t('votes.othersVoting') }}</span>
          <span class="fb-num">👍 {{ v.yesBy.length }} · 👎 {{ v.noBy.length }}</span>
        </p>
        <p class="fb-vote__rule">
          {{ v.kind === 'close' ? t('votes.ruleClose') : t('votes.ruleDispute') }}
        </p>
      </template>
      <p v-else class="fb-vote__result" role="status">
        {{ v.result === 'accepted' ? t('votes.accepted', { n: v.points }) : t('votes.rejected') }}
      </p>
    </AppCard>

    <AppCard v-if="disputable.length" padding="md" class="fb-vote fb-vote--dispute">
      <h3 class="fb-vote__title">{{ t('votes.disputeAsk') }}</h3>
      <div class="fb-vote__disputes">
        <AppButton
          v-for="d in disputable"
          :key="`${d.attemptId}:${d.criterion}`"
          variant="secondary"
          size="sm"
          icon="flag"
          :loading="busy === `${d.attemptId}:${d.criterion}`"
          @click="dispute(d.attemptId, d.criterion)"
        >
          {{ t('votes.disputeButton', { criterion: t(`criteria.${d.criterion}`), text: d.text }) }}
        </AppButton>
      </div>
    </AppCard>
  </div>
</template>

<style scoped>
.fb-votes {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
/* TV: cards side by side so the round points stay on screen. */
.fb-votes--wide {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
}
.fb-votes--wide .fb-vote__tally {
  justify-content: center;
}
.fb-vote__head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.fb-vote__title {
  flex: 1;
  font-size: 1rem;
  margin: 0;
}
.fb-vote__cmp {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin: 10px 0;
}
.fb-vote__cmp dt {
  font-size: var(--fb-text-xs);
  color: var(--fb-text-muted);
}
.fb-vote__cmp dd {
  margin: 2px 0 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.fb-vote__submitted {
  color: #ffd27a;
}
.fb-vote__expected {
  color: #7ff0a8;
}
.fb-vote__actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.fb-vote__tally {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-weight: 600;
}
.fb-vote__rule {
  margin-top: 6px;
  font-size: var(--fb-text-xs);
  color: var(--fb-text-muted);
}
.fb-vote__result {
  font-weight: 700;
}
.fb-vote.is-accepted .fb-vote__result {
  color: var(--fb-green);
}
.fb-vote.is-rejected .fb-vote__result {
  color: var(--fb-red);
}
.fb-vote__disputes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
</style>
