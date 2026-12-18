<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import AppIcon from '@/design-system/components/AppIcon.vue'
import FbLogo from '@/design-system/components/FbLogo.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useGameEffects } from '@/composables/useGameEffects'
import { useGameSounds } from '@/composables/useGameSounds'
import { useBackgroundMusic } from '@/composables/useBackgroundMusic'
import { normalizeRoomCode } from '@/lib/format'
import { usePlaybackStore } from '@/stores/playback'
import { useRoomStore } from '@/stores/room'
import { useSessionsStore } from '@/stores/sessions'
import RoomStage from './room/RoomStage.vue'
import SessionEndedScreen from './room/SessionEndedScreen.vue'

const route = useRoute()
const router = useRouter()
const room = useRoomStore()
const playback = usePlaybackStore()
const sessions = useSessionsStore()
const { t } = useI18n()
const { confirm } = useConfirm()
useGameEffects()
useGameSounds('phone')
useBackgroundMusic('phone')

const code = computed(() => normalizeRoomCode(String(route.params.code ?? '')))
/** Set once the user confirmed leaving, so the route guard doesn't ask twice. */
const leaving = ref(false)

function connect(): void {
  const session = sessions.get(code.value, 'player')
  if (!session) {
    void router.replace({ name: 'join', params: { code: code.value } })
    return
  }
  playback.attach()
  room.connect(code.value, session.token, 'player', session.participantId)
}

function onVisibility(): void {
  if (document.visibilityState !== 'visible') return
  if (room.status === 'reconnecting' || room.status === 'idle') room.reconnectNow()
  else if (room.status === 'connected') void room.sampleClock(3)
}

onMounted(() => {
  connect()
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('online', onVisibility)
})

watch(code, (next, prev) => {
  if (next !== prev) connect()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('online', onVisibility)
  room.disconnect()
  playback.reset()
})

const terminal = computed(
  () => room.status === 'ended' || room.status === 'replaced' || room.status === 'unauthorized',
)

async function confirmLeave(): Promise<boolean> {
  return confirm({
    title: t('lobby.leaveConfirmTitle'),
    body: t('lobby.leaveConfirmBody'),
    confirmLabel: t('lobby.leaveConfirm'),
    cancelLabel: t('lobby.stay'),
    danger: true,
  })
}

async function performLeave(): Promise<void> {
  leaving.value = true
  await room.actions.leave()
  sessions.remove(code.value, 'player')
  room.reset()
  playback.reset()
}

// Browser back (or any navigation away) from a live room asks first.
onBeforeRouteLeave(async () => {
  if (leaving.value || terminal.value || room.fixtureMode) return true
  if (!(await confirmLeave())) return false
  await performLeave()
  return true
})

async function leave(): Promise<void> {
  if (!(await confirmLeave())) return
  await performLeave()
  await router.push({ name: 'landing' })
}

function home(): void {
  leaving.value = true
  void router.push({ name: 'landing' })
}

function rejoin(): void {
  leaving.value = true
  void router.push({ name: 'join', params: { code: code.value } })
}
</script>

<template>
  <main id="main" class="fb-page fb-room">
    <Transition name="fb-fade">
      <div v-if="room.status === 'reconnecting'" class="fb-room__banner" role="status">
        <AppIcon name="wifi-off" :size="18" />
        {{ t('connection.reconnecting') }}
      </div>
    </Transition>

    <SessionEndedScreen
      v-if="room.status === 'ended'"
      :kind="room.endedReason ?? 'room_closed'"
      @home="home"
    />
    <SessionEndedScreen v-else-if="room.status === 'replaced'" kind="replaced" @home="home" @use-here="room.reconnectNow()" />
    <SessionEndedScreen v-else-if="room.status === 'unauthorized'" kind="unauthorized" @home="home" @rejoin="rejoin" />

    <div v-else-if="!room.publicState" class="fb-room__loading" role="status">
      <FbLogo :size="72" />
      <p>{{ t('connection.connecting') }}</p>
    </div>

    <RoomStage v-else @leave="leave" @home="home" />
  </main>
</template>

<style scoped>
.fb-room {
  position: relative;
}
.fb-room__banner {
  position: sticky;
  top: calc(var(--fb-safe-top) + 4px);
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-bottom: 10px;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid rgba(255, 176, 32, 0.45);
  background: rgba(60, 40, 10, 0.85);
  color: #ffd27a;
  font-size: var(--fb-text-sm);
  font-weight: 600;
}
.fb-room__loading {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  color: var(--fb-text-muted);
}
.fb-room__loading :deep(svg) {
  animation: fb-pulse-soft 1.4s ease-in-out infinite;
}
</style>
