<script setup lang="ts">
/** DEV-ONLY: renders every game screen from fixture snapshots (no server needed). */
import { computed, onBeforeUnmount, watch } from 'vue'
import { useRoute } from 'vue-router'
import { isAppLocale, setLocale } from '@/i18n'
import { usePlaybackStore } from '@/stores/playback'
import { useRoomStore } from '@/stores/room'
import RoomStage from '@/screens/room/RoomStage.vue'
import TvStage from '@/screens/tv/TvStage.vue'
import { buildFixtures } from './fixtures'

const route = useRoute()
const room = useRoomStore()
const playback = usePlaybackStore()

const index = buildFixtures(Date.now())
let reactionTimers: Array<ReturnType<typeof setTimeout>> = []
const id = computed(() => (typeof route.query.s === 'string' ? route.query.s : null))
const current = computed(() => (id.value ? (index.find((f) => f.id === id.value) ?? null) : null))

watch(
  () => [id.value, route.query.lang] as const,
  ([fixtureId, lang]) => {
    if (isAppLocale(lang)) setLocale(lang)
    const fixture = fixtureId ? buildFixtures(Date.now()).find((f) => f.id === fixtureId) : null
    if (!fixture) return
    room.loadFixture({
      public: fixture.public,
      private: fixture.private,
      spectator: fixture.spectator ?? null,
      role: fixture.role,
      lastReveal: fixture.lastReveal ?? null,
    })
    playback.loadFixture(fixture.manual ?? null, fixture.manualPrompt ?? null)
    replayReactions(fixture.reactions ?? [])
  },
  { immediate: true },
)

// Reaction preview: replay the fixture's reactions in a loop.
function replayReactions(list: NonNullable<ReturnType<typeof buildFixtures>[number]['reactions']>): void {
  for (const timer of reactionTimers) clearTimeout(timer)
  reactionTimers = []
  if (list.length === 0) return
  const round = () => {
    list.forEach((r, i) => {
      reactionTimers.push(setTimeout(() => room.pushReaction({ id: `demo${i}`, ...r }), i * 280))
    })
    reactionTimers.push(setTimeout(round, 2_600))
  }
  round()
}
onBeforeUnmount(() => {
  for (const timer of reactionTimers) clearTimeout(timer)
})
</script>

<template>
  <div v-if="current && room.publicState" class="fb-gallery-frame">
    <TvStage v-if="current.kind === 'tv'" :key="current.id" />
    <main v-else :key="current.id" class="fb-page">
      <RoomStage />
    </main>
  </div>
  <main v-else class="fb-page fb-gallery">
    <h1>Screen gallery (dev)</h1>
    <p class="fb-muted">Fixtures rendered through the real screen components. Add <code>&amp;lang=en</code> for English.</p>
    <h2>Phone</h2>
    <ul>
      <li v-for="f in index.filter((x) => x.kind === 'phone')" :key="f.id">
        <RouterLink :to="{ query: { s: f.id } }">{{ f.label }}</RouterLink>
        <code>{{ f.id }}</code>
      </li>
    </ul>
    <h2>TV</h2>
    <ul>
      <li v-for="f in index.filter((x) => x.kind === 'tv')" :key="f.id">
        <RouterLink :to="{ query: { s: f.id } }">{{ f.label }}</RouterLink>
        <code>{{ f.id }}</code>
      </li>
    </ul>
  </main>
</template>

<style scoped>
.fb-gallery {
  gap: 10px;
}
.fb-gallery h2 {
  margin-top: 14px;
  font-size: 1.1rem;
}
.fb-gallery li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px solid var(--fb-border);
}
.fb-gallery code {
  color: var(--fb-text-muted);
  font-size: 0.8rem;
}
</style>
