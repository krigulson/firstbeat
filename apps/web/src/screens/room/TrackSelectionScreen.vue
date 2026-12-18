<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ANSWER_FIELD_MAX_LENGTH,
  SEARCH_QUERY_MAX_LENGTH,
  type TrackCandidate,
} from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import CategoryPill from '@/design-system/components/CategoryPill.vue'
import CountdownRing from '@/design-system/components/CountdownRing.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import TextField from '@/design-system/components/TextField.vue'
import { useRoomStore } from '@/stores/room'
import TrackArt from './TrackArt.vue'

const room = useRoomStore()
const { t } = useI18n()

const dj = computed(() => room.privateState?.dj ?? null)
const settings = computed(() => room.publicState?.settings)
const query = ref('')
const searching = ref(false)
const results = ref<TrackCandidate[] | null>(null)
const selectedId = ref<string | null>(null)
const confirming = ref(false)
const refreshing = ref(false)
const customOpen = ref(false)
const custom = ref({ title: '', artist: '', year: '' })
let searchTimer: ReturnType<typeof setTimeout> | null = null
let searchSeq = 0

const lockedIn = computed(() => !!dj.value?.selectedTrack || !!room.round?.trackSelected)
const earned = computed(() => {
  const last = room.lastReveal
  const me = room.participantId
  if (!last || !me || last.reveal.nextDjId !== me) return 0
  return last.reveal.roundPoints[me] ?? 0
})
const list = computed<TrackCandidate[]>(() => results.value ?? dj.value?.suggestions ?? [])
/** "Minu järjekord": songs this player prepared while waiting (D-024). */
const queue = computed(() => room.myQueue.filter((q) => !q.played))
const selectedQueued = ref<string | null>(null)
const selected = computed(
  () =>
    list.value.find((c) => c.id === selectedId.value) ??
    queue.value.find((q) => q.id === selectedQueued.value) ??
    null,
)
function pickQueued(id: string): void {
  selectedId.value = null
  selectedQueued.value = selectedQueued.value === id ? null : id
}
watch(selectedId, (id) => {
  if (id) selectedQueued.value = null
})
onMounted(() => void room.actions.queueRefresh())
const totalMs = computed(() => (settings.value?.trackSelectionTimeSec ?? 30) * 1000)

watch(query, (q) => {
  if (searchTimer) clearTimeout(searchTimer)
  const trimmed = q.trim()
  if (trimmed.length < 2) {
    results.value = null
    searching.value = false
    return
  }
  searching.value = true
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq
    const res = await room.actions.search(trimmed.slice(0, SEARCH_QUERY_MAX_LENGTH))
    if (seq !== searchSeq) return
    searching.value = false
    results.value = res.ok ? res.data.results : []
  }, 350)
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
})

async function refresh(): Promise<void> {
  refreshing.value = true
  selectedId.value = null
  try {
    await room.actions.refreshSuggestions()
  } finally {
    refreshing.value = false
  }
}

async function confirm(): Promise<void> {
  if (!selectedId.value && !selectedQueued.value) return
  confirming.value = true
  try {
    if (selectedQueued.value) await room.actions.selectQueued(selectedQueued.value)
    else if (selectedId.value) await room.actions.selectCandidate(selectedId.value)
  } finally {
    confirming.value = false
  }
}

async function submitCustom(): Promise<void> {
  const title = custom.value.title.trim()
  const artist = custom.value.artist.trim()
  if (!title || !artist) return
  const yearNum = Number.parseInt(custom.value.year, 10)
  const year = Number.isFinite(yearNum) && yearNum >= 1900 && yearNum <= 2100 ? yearNum : null
  confirming.value = true
  try {
    const res = await room.actions.selectCustom({ title, artist, year })
    if (res.ok) customOpen.value = false
  } finally {
    confirming.value = false
  }
}

function yearLabel(c: TrackCandidate): string {
  if (c.year == null) return t('dj.unknownYear')
  return c.yearReliability === 'reliable' ? String(c.year) : `≈ ${c.year}`
}
</script>

<template>
  <section class="fb-pick">
    <header class="fb-pick__head">
      <div class="fb-pick__trophy" :class="{ 'has-points': earned > 0 }" aria-hidden="true">
        <span v-for="i in 8" :key="i" class="fb-pick__confetti" :style="{ '--i': i }" />
        <AppIcon name="trophy" :size="52" />
      </div>
      <p v-if="earned > 0" class="fb-pick__points">
        {{ t('dj.pointsEarned', { n: earned }, earned) }}
      </p>
      <h1 class="fb-pick__title">{{ t('dj.youChoose') }}</h1>
      <div class="fb-pick__timer">
        <CountdownRing
          :deadline="room.publicState?.deadline ?? null"
          :total-ms="totalMs"
          :size="52"
          :urgent-at="8"
        />
      </div>
    </header>

    <div v-if="lockedIn" class="fb-pick__locked" role="status">
      <AppIcon name="check-circle" :size="40" />
      <p class="fb-pick__locked-title">{{ t('game.trackLocked') }}</p>
      <p v-if="dj?.selectedTrack" class="fb-pick__locked-track">
        {{ dj.selectedTrack.title }} — {{ dj.selectedTrack.artists.join(', ') }}
      </p>
    </div>

    <template v-else>
      <div class="fb-pick__cat">
        <CategoryPill :categories="room.round?.categoryIds ?? settings?.categoryIds ?? []" />
        <IconButton
          icon="refresh"
          variant="surface"
          :label="t('dj.refresh')"
          :disabled="refreshing"
          @click="refresh"
        />
      </div>

      <p v-if="searching" class="fb-pick__state" role="status">{{ t('dj.searching') }}</p>
      <p v-else-if="results && results.length === 0" class="fb-pick__state">
        {{ t('dj.noResults') }}
      </p>
      <p
        v-else-if="!results && dj?.suggestionsStatus === 'loading'"
        class="fb-pick__state"
        role="status"
      >
        {{ t('dj.loadingSuggestions') }}
      </p>
      <p v-else-if="!results && dj?.suggestionsStatus === 'empty'" class="fb-pick__state">
        {{ t('dj.emptySuggestions') }}
      </p>
      <p v-else-if="!results && dj?.suggestionsStatus === 'error'" class="fb-pick__state">
        {{ t('dj.errorSuggestions') }}
      </p>

      <template v-if="queue.length && !results">
        <p class="fb-eyebrow fb-pick__queue-title">{{ t('queue.yourQueue') }}</p>
        <ul class="fb-pick__list" :aria-label="t('queue.yourQueue')" data-testid="dj-queue">
          <li v-for="q in queue" :key="q.id">
            <button
              type="button"
              class="fb-pick__row"
              :class="{ 'is-selected': selectedQueued === q.id }"
              :aria-pressed="selectedQueued === q.id"
              :aria-label="t('dj.choose', { title: `${q.title} — ${q.artists.join(', ')}` })"
              @click="pickQueued(q.id)"
            >
              <TrackArt :url="q.artworkUrl" :seed="q.id" :size="56" />
              <span class="fb-pick__meta">
                <span class="fb-pick__song">{{ q.title }}</span>
                <span class="fb-pick__artist">{{ q.artists.join(', ') }}</span>
                <span
                  class="fb-pick__year"
                  :class="{ 'is-approx': q.yearReliability !== 'reliable' }"
                  >{{ yearLabel(q) }}</span
                >
              </span>
              <span class="fb-pick__play" aria-hidden="true">
                <AppIcon :name="selectedQueued === q.id ? 'check' : 'play'" :size="20" />
              </span>
            </button>
          </li>
        </ul>
        <p class="fb-eyebrow fb-pick__queue-title">{{ t('dj.suggestions') }}</p>
      </template>

      <ul class="fb-pick__list" :aria-label="t('dj.suggestions')">
        <li v-for="c in list" :key="c.id">
          <button
            type="button"
            class="fb-pick__row"
            :class="{ 'is-selected': selectedId === c.id }"
            :aria-pressed="selectedId === c.id"
            :aria-label="t('dj.choose', { title: `${c.title} — ${c.artists.join(', ')}` })"
            data-testid="candidate"
            @click="selectedId = selectedId === c.id ? null : c.id"
          >
            <TrackArt :url="c.artworkUrl" :seed="c.id" :size="56" />
            <span class="fb-pick__meta">
              <span class="fb-pick__song" data-testid="candidate-title">{{ c.title }}</span>
              <span class="fb-pick__artist" data-testid="candidate-artist">{{
                c.artists.join(', ')
              }}</span>
              <span
                class="fb-pick__year"
                :class="{ 'is-approx': c.yearReliability !== 'reliable' }"
                >{{ yearLabel(c) }}</span
              >
            </span>
            <span class="fb-pick__play" aria-hidden="true">
              <AppIcon :name="selectedId === c.id ? 'check' : 'play'" :size="20" />
            </span>
          </button>
        </li>
      </ul>

      <TextField
        v-model="query"
        :label="t('dj.searchLabel')"
        hide-label
        type="search"
        icon="search"
        :placeholder="t('dj.searchPlaceholder')"
        :maxlength="SEARCH_QUERY_MAX_LENGTH"
        enterkeyhint="search"
      />

      <AppButton
        v-if="dj?.customEntryAllowed"
        variant="ghost"
        icon="pencil"
        block
        @click="customOpen = true"
      >
        {{ t('dj.customOpen') }}
      </AppButton>

      <div class="fb-pick__bar">
        <AppButton
          variant="primary"
          size="lg"
          block
          icon-right="check"
          :disabled="!selected"
          :loading="confirming"
          @click="confirm"
        >
          {{ confirming ? t('dj.confirming') : t('dj.confirm') }}
        </AppButton>
      </div>
    </template>

    <BottomSheet v-model:open="customOpen" :title="t('dj.customTitle')">
      <form class="fb-pick__custom" novalidate @submit.prevent="submitCustom">
        <p class="fb-pick__custom-hint">{{ t('dj.customHint') }}</p>
        <TextField
          v-model="custom.title"
          :label="t('dj.customSongTitle')"
          icon="music"
          :maxlength="ANSWER_FIELD_MAX_LENGTH"
        />
        <TextField
          v-model="custom.artist"
          :label="t('dj.customArtist')"
          icon="user"
          :maxlength="ANSWER_FIELD_MAX_LENGTH"
        />
        <TextField
          v-model="custom.year"
          :label="t('dj.customYear')"
          icon="calendar"
          inputmode="numeric"
          :maxlength="4"
        />
        <AppButton
          type="submit"
          variant="primary"
          block
          :loading="confirming"
          :disabled="!custom.title.trim() || !custom.artist.trim()"
        >
          {{ t('dj.customSubmit') }}
        </AppButton>
      </form>
    </BottomSheet>
  </section>
</template>

<style scoped>
.fb-pick {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1;
}
.fb-pick__head {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
}
.fb-pick__trophy {
  position: relative;
  display: grid;
  place-items: center;
  width: 120px;
  height: 70px;
  color: var(--fb-gold);
  filter: drop-shadow(0 0 18px rgba(255, 176, 32, 0.5));
}
.fb-pick__confetti {
  position: absolute;
  width: 4px;
  height: 10px;
  border-radius: 2px;
  background: hsl(calc(var(--i) * 47deg) 90% 65%);
  transform: rotate(calc(var(--i) * 41deg)) translateY(-40px);
  opacity: 0;
}
.has-points .fb-pick__confetti {
  opacity: 0.9;
  animation: fb-pick-confetti 1.4s var(--fb-ease-out) both;
  animation-delay: calc(var(--i) * 40ms);
}
.fb-pick__points {
  font-family: var(--fb-font-display);
  font-size: 2.1rem;
  font-weight: 700;
  color: var(--fb-gold);
  text-shadow: 0 0 22px rgba(255, 176, 32, 0.45);
  animation: fb-pop-in 0.5s var(--fb-ease-spring) both;
}
.fb-pick__title {
  font-size: 1.45rem;
}
.fb-pick__timer {
  position: absolute;
  top: 0;
  right: 0;
}
.fb-pick__cat {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.fb-pick__state {
  color: var(--fb-text-muted);
  text-align: center;
  padding: 6px 0;
}
.fb-pick__list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fb-pick__row {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: 10px 12px;
  border-radius: var(--fb-radius-md);
  border: 1px solid var(--fb-border);
  background: linear-gradient(180deg, rgba(36, 28, 61, 0.75), rgba(27, 21, 48, 0.75));
  color: var(--fb-text);
  text-align: left;
  transition:
    border-color var(--fb-dur) ease,
    box-shadow var(--fb-dur) ease;
}
.fb-pick__row.is-selected {
  border-color: rgba(167, 139, 250, 0.9);
  box-shadow: 0 0 20px rgba(123, 92, 255, 0.4);
  background: linear-gradient(180deg, rgba(76, 56, 140, 0.55), rgba(36, 28, 61, 0.75));
}
.fb-pick__meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.fb-pick__song {
  font-weight: 700;
  font-size: 1.05rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fb-pick__artist {
  color: var(--fb-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fb-pick__year {
  font-size: 0.78rem;
  color: var(--fb-text-muted);
}
.fb-pick__year.is-approx {
  color: #ffd27a;
}
.fb-pick__play {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  flex: none;
  border-radius: 50%;
  background: rgba(123, 92, 255, 0.35);
  border: 1px solid rgba(167, 139, 250, 0.4);
  color: #fff;
}
.is-selected .fb-pick__play {
  background: var(--fb-gradient-button);
  box-shadow: var(--fb-glow-primary);
}
.fb-pick__bar {
  position: sticky;
  bottom: 0;
  margin: auto -20px 0;
  padding: 12px 20px calc(var(--fb-safe-bottom) + 6px);
  background: linear-gradient(180deg, rgba(11, 8, 20, 0), var(--fb-bg) 22px);
}
.fb-pick__locked {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  text-align: center;
  color: var(--fb-green);
}
.fb-pick__locked-title {
  font-family: var(--fb-font-display);
  font-size: 1.6rem;
  font-weight: 700;
  color: var(--fb-text);
}
.fb-pick__locked-track {
  color: var(--fb-text-muted);
}
.fb-pick__custom {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.fb-pick__custom-hint {
  color: var(--fb-text-muted);
  font-size: var(--fb-text-sm);
}
@keyframes fb-pick-confetti {
  from {
    transform: rotate(calc(var(--i) * 41deg)) translateY(-10px);
    opacity: 0;
  }
  to {
    transform: rotate(calc(var(--i) * 41deg)) translateY(-46px);
    opacity: 0.9;
  }
}
</style>
