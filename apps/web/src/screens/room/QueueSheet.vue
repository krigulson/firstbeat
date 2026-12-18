<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  MAX_QUEUED_TRACKS,
  SEARCH_QUERY_MAX_LENGTH,
  type GamePhase,
  type TrackCandidate,
} from '@firstbeat/shared'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import TextField from '@/design-system/components/TextField.vue'
import { usePreferencesStore } from '@/stores/preferences'
import { useRoomStore } from '@/stores/room'
import TrackArt from './TrackArt.vue'

/** "Minu järjekord" (D-024): songs a player prepares for their next DJ turn. Only they see it. */
const room = useRoomStore()
const prefs = usePreferencesStore()
const { t } = useI18n()

const LOCKED: ReadonlySet<GamePhase> = new Set<GamePhase>([
  'COUNTDOWN',
  'LISTENING',
  'BUZZ_LOCKED',
  'ANSWERING',
  'ANSWER_VALIDATION',
  'STEAL',
])
const locked = computed(() => {
  const s = room.publicState
  if (!s) return true
  const phase = s.phase === 'PAUSED' || s.phase === 'RECOVERING' ? s.suspendedPhase : s.phase
  return phase != null && LOCKED.has(phase)
})

const query = ref('')
const searching = ref(false)
const results = ref<TrackCandidate[] | null>(null)
const queued = computed(() => new Set(room.myQueue.map((q) => q.id)))
const full = computed(() => room.myQueue.length >= MAX_QUEUED_TRACKS)
let timer: ReturnType<typeof setTimeout> | null = null
let seq = 0

watch(
  () => prefs.queueOpen,
  (open) => {
    if (open) void room.actions.queueRefresh()
  },
)

watch([query, locked], ([q, isLocked]) => {
  if (timer) clearTimeout(timer)
  const trimmed = q.trim()
  if (isLocked || trimmed.length < 2) {
    results.value = null
    searching.value = false
    return
  }
  searching.value = true
  timer = setTimeout(async () => {
    const mine = ++seq
    const res = await room.actions.queueSearch(trimmed.slice(0, SEARCH_QUERY_MAX_LENGTH))
    if (mine !== seq) return
    searching.value = false
    results.value = res.ok ? res.data.results : []
  }, 350)
})
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

function line(c: TrackCandidate): string {
  return `${c.title} — ${c.artists.join(', ')}`
}
</script>

<template>
  <BottomSheet v-model:open="prefs.queueOpen" :title="t('queue.title')">
    <div class="fb-queue" data-testid="queue-sheet">
      <p class="fb-queue__hint">{{ t('queue.hint', { n: MAX_QUEUED_TRACKS }) }}</p>

      <ul v-if="room.myQueue.length" class="fb-queue__list" :aria-label="t('queue.title')">
        <li
          v-for="q in room.myQueue"
          :key="q.id"
          class="fb-queue__row"
          :class="{ 'is-played': q.played }"
        >
          <TrackArt :url="q.artworkUrl" :seed="q.id" :size="44" />
          <span class="fb-queue__meta">
            <span class="fb-queue__song">{{ q.title }}</span>
            <span class="fb-queue__artist">{{ q.artists.join(', ') }}</span>
          </span>
          <AppPill v-if="q.played" tone="muted" size="sm">{{ t('queue.played') }}</AppPill>
          <IconButton
            icon="x"
            variant="surface"
            :label="t('queue.remove', { title: line(q) })"
            @click="room.actions.queueRemove(q.id)"
          />
        </li>
      </ul>
      <p v-else class="fb-queue__empty">{{ t('queue.empty') }}</p>

      <p v-if="locked" class="fb-queue__locked" role="status">
        <AppIcon name="lock" :size="16" /> {{ t('queue.locked') }}
      </p>
      <template v-else>
        <TextField
          v-model="query"
          :label="t('queue.searchLabel')"
          hide-label
          type="search"
          icon="search"
          :placeholder="t('dj.searchPlaceholder')"
          :maxlength="SEARCH_QUERY_MAX_LENGTH"
          enterkeyhint="search"
        />
        <p v-if="searching" class="fb-queue__state" role="status">{{ t('dj.searching') }}</p>
        <p v-else-if="results && results.length === 0" class="fb-queue__state">
          {{ t('dj.noResults') }}
        </p>
        <ul v-if="results?.length" class="fb-queue__list">
          <li v-for="c in results" :key="c.id" class="fb-queue__row">
            <TrackArt :url="c.artworkUrl" :seed="c.id" :size="44" />
            <span class="fb-queue__meta">
              <span class="fb-queue__song">{{ c.title }}</span>
              <span class="fb-queue__artist">{{ c.artists.join(', ') }}</span>
            </span>
            <IconButton
              :icon="queued.has(c.id) ? 'check' : 'plus'"
              variant="surface"
              :label="t('queue.add', { title: line(c) })"
              :disabled="queued.has(c.id) || full"
              data-testid="queue-add"
              @click="room.actions.queueAdd(c.id)"
            />
          </li>
        </ul>
      </template>
    </div>
  </BottomSheet>
</template>

<style scoped>
.fb-queue {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.fb-queue__hint,
.fb-queue__empty,
.fb-queue__state {
  margin: 0;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-queue__locked {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--fb-radius-sm);
  background: rgba(255, 200, 80, 0.08);
  color: var(--fb-gold);
  font-size: var(--fb-text-sm);
}
.fb-queue__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.fb-queue__row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.fb-queue__row.is-played {
  opacity: 0.55;
}
.fb-queue__meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.fb-queue__song {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fb-queue__artist {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
