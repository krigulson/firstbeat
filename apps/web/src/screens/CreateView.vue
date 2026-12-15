<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { DEFAULT_ROOM_SETTINGS, roomSettingsSchema, type RoomPlaylist, type RoomSettings } from '@firstbeat/shared'
import SettingsForm from '@/components/SettingsForm.vue'
import AppButton from '@/design-system/components/AppButton.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import { toAppError } from '@/i18n/errors'
import { api } from '@/lib/api'
import { useIdentityStore } from '@/stores/identity'
import { useProvidersStore } from '@/stores/providers'
import { useSessionsStore } from '@/stores/sessions'
import { useSpotifyStore } from '@/stores/spotify'
import { useToastStore } from '@/stores/toasts'
import SpotifyConnectCard from './room/SpotifyConnectCard.vue'

const { t } = useI18n()
const router = useRouter()
const identity = useIdentityStore()
const providers = useProvidersStore()
const sessions = useSessionsStore()
const toasts = useToastStore()

const settings = ref<RoomSettings>(structuredClone(DEFAULT_ROOM_SETTINGS))
const playlists = ref<RoomPlaylist[]>([])
const busy = ref(false)
const spotify = useSpotifyStore()
/** Spotify setup happens here, before the room exists (the server keeps the account connected). */
const spotifyEnabled = computed(() => providers.mode('spotify')?.available === true)

onMounted(() => void providers.load())

/** Once connected (e.g. after the sign-in popup), choose Spotify as the music source. */
function useSpotify(): void {
  settings.value = { ...settings.value, playbackMode: 'spotify', catalogSource: 'spotify' }
}

async function create(): Promise<void> {
  const parsed = roomSettingsSchema.safeParse(settings.value)
  if (!parsed.success) {
    toasts.error(t('errors.INVALID_SETTINGS'))
    return
  }
  busy.value = true
  try {
    const usePlaylists = parsed.data.songSource === 'playlists' && parsed.data.playbackMode === 'spotify'
    const session = await api.createRoom({
      profile: identity.profile,
      settings: parsed.data,
      ...(usePlaylists ? { playlists: playlists.value } : {}),
    })
    sessions.save(session)
    // push (not replace): browser Back from the room must hit the in-app leave confirmation.
    await router.push({ name: 'room', params: { code: session.code } })
  } catch (e) {
    toasts.error(toAppError(e).userMessage)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main id="main" class="fb-page fb-create">
    <header class="fb-create__top">
      <IconButton icon="arrow-left" :label="t('common.back')" @click="router.push({ name: 'landing' })" />
      <h1 class="fb-create__title">{{ t('create.title') }}</h1>
      <RouterLink class="fb-create__me" :to="{ name: 'profile', query: { next: '/create' } }" :aria-label="t('profile.edit')">
        <PlayerAvatar :avatar="identity.avatar" :size="36" />
      </RouterLink>
    </header>
    <p class="fb-create__hint">{{ t('create.quickStartHint') }}</p>

    <form class="fb-create__form" novalidate @submit.prevent="create">
      <SettingsForm v-model="settings" v-model:playlists="playlists" :spotify-connected="spotify.connected">
        <template #music>
          <SpotifyConnectCard v-if="spotifyEnabled" context="create" @connected="useSpotify" />
        </template>
      </SettingsForm>
      <div class="fb-create__bar">
        <AppButton type="submit" variant="primary" size="lg" block icon-right="plus" :loading="busy">
          {{ busy ? t('create.creating') : t('create.submit') }}
        </AppButton>
      </div>
    </form>
  </main>
</template>

<style scoped>
.fb-create {
  gap: 8px;
  padding-bottom: 0;
}
.fb-create__top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fb-create__title {
  flex: 1;
  text-align: center;
  font-size: 1.3rem;
}
.fb-create__me {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
}
.fb-create__hint {
  margin-bottom: 10px;
  text-align: center;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-create__form {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.fb-create__bar {
  position: sticky;
  bottom: 0;
  margin: 0 -20px;
  padding: 14px 20px calc(var(--fb-safe-bottom) + 16px);
  background: linear-gradient(180deg, rgba(11, 8, 20, 0), var(--fb-bg) 22px);
}
</style>
