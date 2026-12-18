<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ANSWER_FIELD_MAX_LENGTH,
  CATEGORIES,
  type AnswerInput,
  type CriterionId,
} from '@firstbeat/shared'
import AppSegmented from '@/design-system/components/AppSegmented.vue'
import { usePreferencesStore } from '@/stores/preferences'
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
const prefs = usePreferencesStore()
const { t } = useI18n()
const { confirm } = useConfirm()

const answer = computed(() => room.privateState?.answer ?? null)
const criteria = computed<CriterionId[]>(() => answer.value?.criteria ?? [])
const values = reactive<Record<CriterionId, string>>({ title: '', artist: '', year: '' })
const sending = ref(false)
const totalMs = computed(() => (room.publicState?.settings.answerTimeSec ?? 15) * 1000)
const { remainingMs } = useCountdown(() => answer.value?.deadline ?? null, undefined, 100)

// ── multiple choice (D-024): same points as typing, a per-device preference ──
const aloud = computed(() => room.publicState?.settings.answerStyle === 'aloud')
const options = computed(() => answer.value?.options ?? null)
const hasOptions = computed(
  () => !!options.value && (!!options.value.title || !!options.value.artist),
)
const choosing = computed(() => prefs.answerMode === 'choose')
const modeOptions = computed(() => [
  { value: 'type' as const, label: t('answer.modeType') },
  { value: 'choose' as const, label: t('answer.modeChoose') },
])
function choicesFor(c: CriterionId): string[] | null {
  if (!choosing.value || c === 'year') return null
  return options.value?.[c] ?? null
}
/** Year stepper start: the middle of the room's decade category, else 2000 (public info only). */
const yearStart = computed(() => {
  const ids = room.publicState?.settings.categoryIds ?? []
  const decade = CATEGORIES.find((cat) => ids.includes(cat.id) && cat.kind === 'decade')
  return decade && 'decade' in decade && typeof decade.decade === 'number'
    ? decade.decade + 5
    : 2000
})
const yearTouched = ref(false)
function stepYear(delta: number): void {
  const current = yearTouched.value ? Number(values.year) || yearStart.value : yearStart.value
  values.year = String(Math.min(new Date().getFullYear(), Math.max(1900, current + delta)))
  yearTouched.value = true
}

// New attempt → clear the form.
watch(
  () => answer.value?.attemptId,
  () => {
    values.title = ''
    values.artist = ''
    values.year = ''
    yearTouched.value = false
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
  const ok = await confirm({
    title: t('answer.skipConfirm'),
    confirmLabel: t('answer.close'),
    cancelLabel: t('common.cancel'),
  })
  if (ok) await room.actions.submitAnswer({})
}

// Friendly: send whatever was typed just before the server deadline (which would count as empty).
watch(remainingMs, (ms) => {
  if (
    ms > 0 &&
    ms < 450 &&
    !answer.value?.submitted &&
    !sending.value &&
    Object.keys(payload()).length > 0
  )
    void submit()
})

const LABELS: Record<CriterionId, string> = {
  title: 'criteria.title',
  artist: 'criteria.artist',
  year: 'criteria.year',
}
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
      <PlayerAvatar
        v-if="room.me"
        class="fb-answer__avatar"
        :avatar="room.me.avatar"
        :size="64"
        highlight
      />
      <IconButton icon="x" :label="t('answer.close')" :disabled="answer?.submitted" @click="skip" />
    </header>
    <h1 class="fb-answer__title">{{ t('answer.yourTurn') }}</h1>

    <div v-if="answer?.submitted" class="fb-answer__sent" role="status">
      <AppIcon name="check-circle" :size="44" />
      <p>{{ t('answer.submitted') }}</p>
    </div>

    <div v-else-if="aloud" class="fb-answer__aloud" data-testid="answer-aloud">
      <p class="fb-answer__aloud-icon" aria-hidden="true">🗣️</p>
      <p class="fb-answer__aloud-title">{{ t('answer.aloudTitle') }}</p>
      <ul class="fb-answer__aloud-list">
        <li v-for="c in criteria" :key="c">
          <AppIcon :name="CRITERION_ICONS[c]" :size="18" /> {{ t(LABELS[c]) }}
        </li>
      </ul>
      <p class="fb-answer__hint">{{ t('answer.aloudHint') }}</p>
      <AppButton
        variant="success"
        size="lg"
        block
        icon-right="check"
        :loading="sending"
        @click="submit"
      >
        {{ t('answer.aloudDone') }}
      </AppButton>
    </div>

    <form v-else class="fb-answer__form" novalidate autocomplete="off" @submit.prevent="submit">
      <AppSegmented
        v-if="hasOptions"
        v-model="prefs.answerMode"
        :label="t('answer.modeLabel')"
        :options="modeOptions"
      />
      <template v-for="(c, i) in criteria" :key="c">
        <fieldset v-if="choicesFor(c)" class="fb-answer__choices" :data-testid="`choices-${c}`">
          <legend class="fb-answer__legend">
            <AppIcon :name="CRITERION_ICONS[c]" :size="16" /> {{ t(LABELS[c]) }}
          </legend>
          <button
            v-for="opt in choicesFor(c)"
            :key="opt"
            type="button"
            class="fb-answer__choice"
            :class="{ 'is-picked': values[c] === opt }"
            :aria-pressed="values[c] === opt"
            @click="values[c] = values[c] === opt ? '' : opt"
          >
            {{ opt }}
          </button>
        </fieldset>
        <div
          v-else-if="choosing && c === 'year'"
          class="fb-answer__year"
          :data-testid="'year-stepper'"
        >
          <span class="fb-answer__legend"
            ><AppIcon :name="CRITERION_ICONS[c]" :size="16" /> {{ t(LABELS[c]) }}</span
          >
          <div class="fb-answer__year-row">
            <button
              type="button"
              class="fb-answer__step"
              :aria-label="t('answer.yearMinus10')"
              @click="stepYear(-10)"
            >
              −10
            </button>
            <button
              type="button"
              class="fb-answer__step"
              :aria-label="t('answer.yearMinus1')"
              @click="stepYear(-1)"
            >
              −1
            </button>
            <output class="fb-answer__year-value fb-num" :class="{ 'is-unset': !yearTouched }">{{
              yearTouched ? values.year : yearStart
            }}</output>
            <button
              type="button"
              class="fb-answer__step"
              :aria-label="t('answer.yearPlus1')"
              @click="stepYear(1)"
            >
              +1
            </button>
            <button
              type="button"
              class="fb-answer__step"
              :aria-label="t('answer.yearPlus10')"
              @click="stepYear(10)"
            >
              +10
            </button>
          </div>
          <p v-if="!yearTouched" class="fb-answer__hint">{{ t('answer.yearTapHint') }}</p>
        </div>
        <TextField
          v-else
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
          :autofocus="i === 0 && !choosing"
        />
      </template>
      <AppButton
        type="submit"
        variant="success"
        size="lg"
        block
        icon-right="check"
        :loading="sending"
      >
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
.fb-answer__choices {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
}
.fb-answer__legend {
  grid-column: 1 / -1;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
  font-weight: 600;
  color: var(--fb-text-muted);
}
.fb-answer__choice {
  min-height: 52px;
  padding: 8px 10px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.7);
  color: var(--fb-text);
  font-weight: 600;
  line-height: 1.2;
  overflow-wrap: anywhere;
  text-align: center;
}
.fb-answer__choice.is-picked {
  border-color: var(--fb-green);
  background: rgba(34, 197, 94, 0.18);
  color: #c9f7da;
}
.fb-answer__year {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.fb-answer__year-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.fb-answer__step {
  min-width: 52px;
  min-height: 48px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.7);
  color: var(--fb-text);
  font-weight: 700;
}
.fb-answer__year-value {
  flex: 1;
  text-align: center;
  font-family: var(--fb-font-display);
  font-size: 1.8rem;
  font-weight: 700;
  color: var(--fb-gold);
}
.fb-answer__year-value.is-unset {
  opacity: 0.4;
}
.fb-answer__aloud {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  text-align: center;
}
.fb-answer__aloud-icon {
  font-size: 4rem;
  line-height: 1;
  animation: fb-pop-in 0.4s var(--fb-ease-spring) both;
}
.fb-answer__aloud-title {
  font-family: var(--fb-font-display);
  font-size: 1.5rem;
  font-weight: 700;
}
.fb-answer__aloud-list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.fb-answer__aloud-list li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.7);
  font-weight: 600;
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
