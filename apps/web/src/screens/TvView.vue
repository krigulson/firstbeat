<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppButton from '@/design-system/components/AppButton.vue'
import FbLogo from '@/design-system/components/FbLogo.vue'
import FbWordmark from '@/design-system/components/FbWordmark.vue'
import TextField from '@/design-system/components/TextField.vue'
import { useGameEffects } from '@/composables/useGameEffects'
import { useGameSounds } from '@/composables/useGameSounds'
import { useBackgroundMusic } from '@/composables/useBackgroundMusic'
import { toAppError } from '@/i18n/errors'
import { api } from '@/lib/api'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/format'
import { usePlaybackStore } from '@/stores/playback'
import { useRoomStore } from '@/stores/room'
import { useSessionsStore } from '@/stores/sessions'
import SessionEndedScreen from './room/SessionEndedScreen.vue'
import TvStage from './tv/TvStage.vue'

const route = useRoute()
const router = useRouter()
const room = useRoomStore()
const playback = usePlaybackStore()
const sessions = useSessionsStore()
const { t } = useI18n()
useGameEffects({ haptics: false })
useGameSounds('tv')
useBackgroundMusic('tv')

const code = ref(normalizeRoomCode(String(route.params.code ?? '')))
const busy = ref(false)
const error = ref<string | null>(null)
const connected = computed(() => room.role === 'spectator' && room.code === normalizeRoomCode(code.value))

function connectWith(sessionCode: string): boolean {
  const session = sessions.get(sessionCode, 'spectator')
  if (!session) return false
  playback.attach()
  room.connect(sessionCode, session.token, 'spectator', session.participantId)
  return true
}

async function start(): Promise<void> {
  const normalized = normalizeRoomCode(code.value)
  if (!isValidRoomCode(normalized)) {
    error.value = t('landing.invalidCode')
    return
  }
  error.value = null
  busy.value = true
  try {
    const previous = sessions.get(normalized, 'spectator')
    const session = await api.spectate(normalized, previous?.token)
    sessions.save(session)
    if (route.params.code !== session.code) await router.replace({ name: 'tv', params: { code: session.code } })
    connectWith(session.code)
  } catch (e) {
    error.value = toAppError(e).userMessage
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  if (isValidRoomCode(code.value) && !connectWith(code.value)) void start()
})

watch(
  () => room.status,
  (s) => {
    if (s === 'unauthorized') error.value = t('session.invalidHint')
  },
)

onBeforeUnmount(() => {
  room.disconnect()
  playback.reset()
})

function exit(): void {
  room.reset()
  void router.push({ name: 'landing' })
}
</script>

<template>
  <main id="main" class="fb-tvview">
    <TvStage v-if="connected && room.publicState && room.status !== 'ended' && room.status !== 'unauthorized'" @exit="exit" />

    <div v-else-if="room.status === 'ended' && connected" class="fb-page">
      <SessionEndedScreen :kind="room.endedReason ?? 'room_closed'" @home="exit" />
    </div>

    <div v-else-if="connected && room.status !== 'unauthorized'" class="fb-tvview__loading" role="status">
      <FbLogo :size="96" />
      <p>{{ t('tv.connecting') }}</p>
    </div>

    <div v-else class="fb-tvview__connect">
      <FbWordmark layout="stacked" size="lg" />
      <h1 class="fb-tvview__title">{{ t('tv.connectTitle') }}</h1>
      <p class="fb-tvview__hint">{{ t('tv.connectHint') }}</p>
      <form class="fb-tvview__form" novalidate @submit.prevent="start">
        <TextField
          v-model="code"
          :label="t('landing.codeLabel')"
          hide-label
          :placeholder="t('landing.codePlaceholder')"
          :maxlength="7"
          uppercase
          mono
          icon="tv"
          :error="error"
          autofocus
        />
        <AppButton type="submit" variant="primary" size="lg" block :loading="busy">
          {{ busy ? t('tv.connecting') : t('tv.connect') }}
        </AppButton>
      </form>
    </div>
  </main>
</template>

<style scoped>
.fb-tvview {
  min-height: 100vh;
  min-height: 100dvh;
}
.fb-tvview__loading {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  color: var(--fb-text-muted);
}
.fb-tvview__loading :deep(svg) {
  animation: fb-pulse-soft 1.4s ease-in-out infinite;
}
.fb-tvview__connect {
  min-height: 100vh;
  min-height: 100dvh;
  max-width: 520px;
  margin: 0 auto;
  padding: 40px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  text-align: center;
}
.fb-tvview__title {
  margin-top: 20px;
  font-size: 1.8rem;
}
.fb-tvview__hint {
  color: var(--fb-text-muted);
}
.fb-tvview__form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  margin-top: 12px;
}
</style>
