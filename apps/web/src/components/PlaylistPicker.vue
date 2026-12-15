<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { MAX_ROOM_PLAYLISTS, type RoomPlaylist } from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import { useSpotifyStore } from '@/stores/spotify'

/**
 * The host's own Spotify playlists as the song source (D-023). Spotify gives the songs only of the
 * account's own (or collaborative) playlists; others are shown with a hint to copy them first.
 */
const model = defineModel<RoomPlaylist[]>({ required: true })
withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false })
const spotify = useSpotifyStore()
const { t } = useI18n()

onMounted(() => void spotify.loadPlaylists())

const list = computed(() => (spotify.playlists?.status === 'ok' ? spotify.playlists.playlists : null))
const own = computed(() => list.value?.filter((p) => p.readable) ?? [])
const others = computed(() => list.value?.filter((p) => !p.readable) ?? [])
const full = computed(() => model.value.length >= MAX_ROOM_PLAYLISTS)

function isOn(id: string): boolean {
  return model.value.some((p) => p.id === id)
}

function toggle(id: string, name: string): void {
  model.value = isOn(id) ? model.value.filter((p) => p.id !== id) : [...model.value, { id, name }]
}

async function reconnect(): Promise<void> {
  await spotify.beginConnect(() => void spotify.loadPlaylists())
}
</script>

<template>
  <div class="fb-pl">
    <p v-if="spotify.playlistsLoading && !list" class="fb-pl__tip">{{ t('common.loading') }}</p>
    <template v-else-if="spotify.playlists?.status === 'needs_reconnect'">
      <p class="fb-pl__warn">{{ t('playlists.needsReconnect') }}</p>
      <AppButton variant="secondary" size="sm" icon="link" @click="reconnect">{{ t('playlists.reconnect') }}</AppButton>
    </template>
    <p v-else-if="spotify.playlists && spotify.playlists.status !== 'ok'" class="fb-pl__warn">
      {{ t(`playlists.problems.${spotify.playlists.status}`) }}
    </p>
    <template v-else-if="list">
      <p class="fb-pl__tip">{{ t('playlists.intro', { n: MAX_ROOM_PLAYLISTS }) }}</p>
      <p v-if="own.length === 0" class="fb-pl__warn">{{ t('playlists.noneOwn') }}</p>
      <ul class="fb-pl__list" role="group" :aria-label="t('playlists.title')">
        <li v-for="p in own" :key="p.id">
          <button
            type="button"
            role="checkbox"
            class="fb-pl__row"
            :class="{ 'is-on': isOn(p.id) }"
            :aria-checked="isOn(p.id)"
            :disabled="disabled || (!isOn(p.id) && full)"
            data-testid="playlist-option"
            @click="toggle(p.id, p.name)"
          >
            <img v-if="p.imageUrl" class="fb-pl__img" :src="p.imageUrl" alt="" />
            <span v-else class="fb-pl__img fb-pl__img--none"><AppIcon name="list" :size="18" /></span>
            <span class="fb-pl__name">{{ p.name }}</span>
            <span v-if="p.trackCount != null" class="fb-pl__count">{{ t('playlists.songs', { n: p.trackCount }, p.trackCount) }}</span>
            <AppIcon v-if="isOn(p.id)" name="check" :size="18" />
          </button>
        </li>
      </ul>
      <details v-if="others.length" class="fb-pl__others">
        <summary>{{ t('playlists.othersTitle', { n: others.length }) }}</summary>
        <p class="fb-pl__tip">{{ t('playlists.othersHint') }}</p>
        <ul class="fb-pl__list">
          <li v-for="p in others" :key="p.id" class="fb-pl__row is-off">
            <span class="fb-pl__name">{{ p.name }}</span>
          </li>
        </ul>
      </details>
      <AppButton variant="ghost" size="sm" icon="refresh" :loading="spotify.playlistsLoading" @click="spotify.loadPlaylists()">
        {{ t('playlists.refresh') }}
      </AppButton>
    </template>
  </div>
</template>

<style scoped>
.fb-pl {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
}
.fb-pl__tip {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-pl__warn {
  font-size: var(--fb-text-sm);
  color: var(--fb-gold);
}
.fb-pl__list {
  list-style: none;
  margin: 0;
  padding: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.fb-pl__row {
  width: 100%;
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px 6px 6px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: var(--fb-surface-2);
  color: var(--fb-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.fb-pl__row.is-on {
  border-color: var(--fb-green);
  box-shadow: 0 0 0 1px var(--fb-green) inset;
}
.fb-pl__row:disabled,
.fb-pl__row.is-off {
  opacity: 0.55;
  cursor: default;
}
.fb-pl__img {
  width: 40px;
  height: 40px;
  border-radius: 6px;
  object-fit: cover;
  flex: none;
}
.fb-pl__img--none {
  display: grid;
  place-items: center;
  background: var(--fb-surface-3);
}
.fb-pl__name {
  flex: 1;
  font-weight: 600;
}
.fb-pl__count {
  font-size: var(--fb-text-xs);
  color: var(--fb-text-muted);
}
.fb-pl__others {
  width: 100%;
}
.fb-pl__others summary {
  cursor: pointer;
  min-height: 40px;
  display: flex;
  align-items: center;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
</style>
