<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ANSWER_FIELD_MAX_LENGTH, type AnswerInput, type CriterionId } from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import TextField from '@/design-system/components/TextField.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useCountdown } from '@/composables/useServerClock'
import { CRITERION_ICONS } from '@/lib/game'
import { useRoomStore } from '@/stores/room'

const room = useRoomStore()
const { t } = useI18n()
const { confirm } = useConfirm()

const answer = computed(() => room.privateState?.answer ?? null)
const criteria = computed<CriterionId[]>(() => answer.value?.criteria ?? [])
const values = reactive<Record<CriterionId, string>>({ title: '', artist: '', year: '' })
const sending = ref(false)
const totalMs = computed(() => (room.publicState?.settings.answerTimeSec ?? 15) * 1000)
const { remainingMs } = useCountdown(() => answer.value?.deadline ?? null, undefined, 100)

// New attempt → clear the form.
watch(
  () => answer.value?.attemptId,
  () => {
    values.title = ''
    values.artist = ''
    values.year = ''
  },
)

function payload(): AnswerInput {
  const out: AnswerInput = {}
  for (const c of criteria.value) {
    const v = values[c].trim()
    if (v) out[c] = c === 'year' ? v.slice(0, 8) : v.slice(0, ANSWER_FIELD_MAX_LENGTH)
  }
  return out
}

async function submit(): Promise<void> {
  if (sending.value || answer.value?.submitted) return
  sending.value = true
  try {
    await room.actions.submitAnswer(payload())
  } finally {
    sending.value = false
  }
}

async function skip(): Promise<void> {
  const ok = await confirm({ title: t('answer.skipConfirm'), confirmLabel: t('answer.close'), cancelLabel: t('common.cancel') })
  if (ok) await room.actions.submitAnswer({})
}

// Friendly: send whatever was typed just before the server deadline (which would count as empty).
watch(remainingMs, (ms) => {
  if (ms > 0 && ms < 450 && !answer.value?.submitted && !sending.value && Object.keys(payload()).length > 0) void submit()
})

const LABELS: Record<CriterionId, string> = { title: 'criteria.title', artist: 'criteria.artist', year: 'criteria.year' }
const PLACEHOLDERS: Record<CriterionId, string> = {
  title: 'answer.placeholderTitle',
  artist: 'answer.placeholderArtist',
  year: 'answer.placeholderYear',
}
</script>

<template>
  <section class="fb-answer">
    <header class="fb-answer__top">
      <CountdownRing :deadline="answer?.deadline ?? null" :total-ms="totalMs" :size="52" />
      <PlayerAvatar v-if="room.me" class="fb-answer__avatar" :avatar="room.me.avatar" :size="64" highlight />
      <IconButton icon="x" :label="t('answer.close')" :disabled="answer?.submitted" @click="skip" />
    </header>
    <h1 class="fb-answer__title">{{ t('answer.yourTurn') }}</h1>

    <div v-if="answer?.submitted" class="fb-answer__sent" role="status">
      <AppIcon name="check-circle" :size="44" />
      <p>{{ t('answer.submitted') }}</p>
    </div>

    <form v-else class="fb-answer__form" novalidate autocomplete="off" @submit.prevent="submit">
      <TextField
        v-for="(c, i) in criteria"
        :key="c"
        v-model="values[c]"
        layout="card"
        :label="t(LABELS[c])"
        :placeholder="t(PLACEHOLDERS[c])"
        :icon="CRITERION_ICONS[c]"
        :inputmode="c === 'year' ? 'numeric' : 'text'"
        :maxlength="c === 'year' ? 4 : ANSWER_FIELD_MAX_LENGTH"
        autocomplete="off"
        :spellcheck="false"
        autocapitalize="off"
        :enterkeyhint="i === criteria.length - 1 ? 'send' : 'next'"
        :autofocus="i === 0"
      />
      <AppButton type="submit" variant="success" size="lg" block icon-right="check" :loading="sending">
        {{ sending ? t('answer.submitting') : t('answer.submit') }}
      </AppButton>
      <p class="fb-answer__hint">{{ t('answer.onlyOffered') }}</p>
    </form>
  </section>
</template>

<style scoped>
.fb-answer {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1;
}
.fb-answer__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fb-answer__avatar {
  margin-top: 10px;
}
.fb-answer__title {
  text-align: center;
  font-size: 1.75rem;
  margin-bottom: 6px;
}
.fb-answer__form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.fb-answer__form :deep(.fb-btn) {
  margin-top: 8px;
}
.fb-answer__hint {
  text-align: center;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-answer__sent {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--fb-green);
  font-family: var(--fb-font-display);
  font-size: 1.4rem;
  font-weight: 700;
  animation: fb-pop-in 0.4s var(--fb-ease-spring) both;
}
</style>
