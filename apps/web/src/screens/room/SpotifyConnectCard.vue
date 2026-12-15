<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import { useRoomStore } from '@/stores/room'
import { useSpotifyStore } from '@/stores/spotify'
import { useToastStore } from '@/stores/toasts'

/** Host-only Spotify setup inside the lobby's sound card. */
/**
 * lobby  – the room's Spotify setup (device, switch the room to Spotify).
 * create – before a room exists: just connect the server's Spotify account; the settings form
 *          below chooses Spotify as the music source.
 */
const props = withDefaults(defineProps<{ context?: 'lobby' | 'create' }>(), { context: 'lobby' })
const inLobby = computed(() => props.context === 'lobby')
const emit = defineEmits<{ connected: [] }>()
const room = useRoomStore()
const spotify = useSpotifyStore()
const toasts = useToastStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const switching = ref(false)

const mode = computed(() => room.publicState?.settings.playbackMode ?? 'manual')
const device = computed(() => spotify.status?.device ?? null)
const deviceList = computed(() => (spotify.devices?.status === 'ok' ? spotify.devices.devices : null))
const picked = computed(() => spotify.devices?.status === 'ok' && spotify.devices.picked)
const selecting = ref(false)

function onDevicesToggle(event: Event): void {
  if ((event.target as HTMLDetailsElement).open) void spotify.loadDevices()
}

async function pickDevice(id: string | null): Promise<void> {
  selecting.value = true
  try {
    await spotify.selectDevice(id)
  } finally {
    selecting.value = false
  }
}

function deviceIcon(type: string | null): 'tv' | 'phone' | 'speaker' | 'headphones' | 'radio' {
  const kind = (type ?? '').toLowerCase()
  if (kind === 'tv' || kind === 'computer' || kind === 'tablet') return 'tv'
  if (kind === 'smartphone') return 'phone'
  if (kind === 'speaker' || kind === 'avr' || kind === 'stb' || kind === 'audiodongle' || kind === 'castaudio') return 'speaker'
  return 'radio'
}

const linkDisplay = computed(() => spotify.link?.url.replace(/^https?:\/\//, '') ?? '')

async function setMode(next: 'spotify' | 'manual'): Promise<void> {
  switching.value = true
  try {
    // Spotify mode: the DJ searches all of Spotify (years come from MusicBrainz on the server).
    const res = await room.actions.updateSettings({
      playbackMode: next,
      catalogSource: next === 'spotify' ? 'spotify' : 'builtin',
    })
    if (res.ok && next === 'spotify') toasts.success(t('spotify.nowInUse'))
  } finally {
    switching.value = false
  }
}

async function connect(): Promise<void> {
  const result = await spotify.beginConnect(() => {
    toasts.success(t('spotify.connectedToast'))
    if (inLobby.value && mode.value !== 'spotify') void setMode('spotify')
    else emit('connected')
  })
  if (result === 'failed') toasts.error(t('spotify.errorToast'))
}

async function copyLink(): Promise<void> {
  const url = spotify.link?.url
  if (!url) return
  try {
    await navigator.clipboard.writeText(url)
    toasts.success(t('lobby.linkCopied'))
  } catch {
    toasts.info(url)
  }
}

async function disconnect(): Promise<void> {
  if (inLobby.value && mode.value === 'spotify') await setMode('manual')
  await spotify.disconnect()
}

onMounted(async () => {
  if (!inLobby.value) {
    await spotify.refresh()
    return
  }
  const result = route.query.spotify
  if (result !== undefined) void router.replace({ query: { ...route.query, spotify: undefined } })
  await spotify.refresh()
  if (result === 'connected' && spotify.connected) {
    toasts.success(t('spotify.connectedToast'))
    if (mode.value !== 'spotify') await setMode('spotify')
  }
})

/** Coming back from the sign-in window: check right away instead of waiting for the next poll. */
function onFocus(): void {
  if (spotify.link && document.visibilityState === 'visible') void spotify.refresh()
}
window.addEventListener('focus', onFocus)
document.addEventListener('visibilitychange', onFocus)

onBeforeUnmount(() => {
  spotify.stopPolling()
  window.removeEventListener('focus', onFocus)
  document.removeEventListener('visibilitychange', onFocus)
})
</script>

<template>
  <div class="fb-spot">
    <div class="fb-spot__head">
      <span class="fb-spot__icon"><AppIcon name="radio" :size="18" /></span>
      <span class="fb-spot__title">{{ t('spotify.title') }}</span>
      <AppPill :tone="spotify.connected ? 'success' : 'muted'" size="sm">
        {{ spotify.connected ? t('spotify.connected') : t('spotify.notConnected') }}
      </AppPill>
    </div>

    <template v-if="spotify.link">
      <template v-if="spotify.linkMode === 'remote'">
        <p class="fb-spot__text">{{ t('spotify.linkTitle') }}</p>
        <code class="fb-spot__link" data-testid="spotify-link">{{ linkDisplay }}</code>
        <p class="fb-spot__tip">{{ t('spotify.linkHint') }}</p>
      </template>
      <template v-else>
        <p class="fb-spot__text">{{ spotify.linkMode === 'popup' ? t('spotify.popupOpened') : t('spotify.popupBlocked') }}</p>
        <!-- The popup already used its one-time code: "again" asks for a fresh link. -->
        <button v-if="spotify.linkMode === 'popup'" type="button" class="fb-spot__open" data-testid="spotify-link" @click="connect">
          <AppIcon name="link" :size="16" />{{ t('spotify.openAgain') }}
        </button>
        <a v-else class="fb-spot__open" :href="spotify.link.url" target="_blank" data-testid="spotify-link">
          <AppIcon name="link" :size="16" />{{ t('spotify.openSignIn') }}
        </a>
      </template>
      <p class="fb-spot__waiting" role="status"><span class="fb-spot__dot" aria-hidden="true" />{{ t('spotify.waiting') }}</p>
      <div class="fb-spot__actions">
        <AppButton v-if="spotify.linkMode === 'remote'" variant="secondary" size="sm" icon="copy" @click="copyLink">{{ t('spotify.copy') }}</AppButton>
        <AppButton variant="ghost" size="sm" @click="spotify.cancelLink()">{{ t('common.cancel') }}</AppButton>
      </div>
    </template>

    <template v-else-if="!spotify.connected">
      <p class="fb-spot__tip">{{ t('spotify.intro') }}</p>
      <AppButton variant="secondary" size="sm" icon="link" :loading="spotify.loading" @click="connect">
        {{ t('spotify.connect') }}
      </AppButton>
    </template>

    <template v-else>
      <p v-if="device?.status === 'ok'" class="fb-spot__text">{{ t('spotify.device', { name: device.name }) }}</p>
      <p v-else-if="device" class="fb-spot__warn">{{ t(`spotify.deviceProblems.${device.status}`) }}</p>
      <details v-if="inLobby" class="fb-spot__devices" @toggle="onDevicesToggle">
        <summary data-testid="spotify-devices">{{ t('spotify.chooseDevice') }}</summary>
        <p v-if="spotify.devicesLoading && !deviceList" class="fb-spot__tip">{{ t('common.loading') }}</p>
        <ul v-if="deviceList" class="fb-spot__list" role="radiogroup" :aria-label="t('spotify.chooseDevice')">
          <li v-for="d in deviceList" :key="d.id">
            <button
              type="button"
              role="radio"
              class="fb-spot__dev"
              :class="{ 'is-on': d.chosen }"
              :aria-checked="d.chosen"
              :disabled="d.isRestricted || selecting"
              @click="pickDevice(d.id)"
            >
              <AppIcon :name="deviceIcon(d.type)" :size="18" />
              <span class="fb-spot__dev-name">{{ d.name }}</span>
              <span v-if="d.isRestricted" class="fb-spot__dev-note">{{ t('spotify.deviceRestricted') }}</span>
              <span v-else-if="d.isActive" class="fb-spot__dev-note">{{ t('spotify.deviceActive') }}</span>
            </button>
          </li>
        </ul>
        <p v-else-if="spotify.devices && spotify.devices.status !== 'ok'" class="fb-spot__warn">
          {{ t(`spotify.deviceProblems.${spotify.devices.status}`) }}
        </p>
        <p class="fb-spot__tip">{{ t('spotify.deviceMissing') }}</p>
        <div class="fb-spot__actions">
          <AppButton variant="ghost" size="sm" icon="refresh" :loading="spotify.devicesLoading" @click="spotify.loadDevices()">
            {{ t('spotify.refreshDevices') }}
          </AppButton>
          <AppButton v-if="picked" variant="ghost" size="sm" @click="pickDevice(null)">{{ t('spotify.deviceAuto') }}</AppButton>
        </div>
      </details>
      <p class="fb-spot__tip">{{ t('spotify.screenWarning') }}</p>
      <div class="fb-spot__actions">
        <AppButton v-if="inLobby && mode !== 'spotify'" variant="primary" size="sm" icon="play" :loading="switching" @click="setMode('spotify')">
          {{ t('spotify.use') }}
        </AppButton>
        <AppButton variant="ghost" size="sm" icon="refresh" @click="spotify.refresh()">{{ t('spotify.checkAgain') }}</AppButton>
        <AppButton v-if="inLobby && mode === 'spotify'" variant="ghost" size="sm" icon="speaker" :loading="switching" @click="setMode('manual')">
          {{ t('spotify.useManual') }}
        </AppButton>
        <!-- Forgetting the server's account: the host, or anyone on the server computer itself. -->
        <AppButton
          v-if="inLobby ? room.isHost : spotify.status?.sameDevice"
          variant="ghost"
          size="sm"
          icon="x"
          :loading="spotify.loading"
          @click="disconnect"
        >
          {{ t('spotify.disconnect') }}
        </AppButton>
      </div>
    </template>
    <p class="fb-spot__note">{{ t('spotify.testingNote') }}</p>
  </div>
</template>

<style scoped>
.fb-spot {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding-top: 10px;
  border-top: 1px solid var(--fb-border);
}
.fb-spot__head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  font-weight: 700;
}
.fb-spot__title {
  flex: 1;
}
.fb-spot__icon {
  display: inline-flex;
  color: var(--fb-green);
}
.fb-spot__text {
  font-weight: 500;
}
.fb-spot__tip,
.fb-spot__note {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-spot__note {
  font-size: var(--fb-text-xs);
  color: var(--fb-text-faint);
}
.fb-spot__warn {
  font-size: var(--fb-text-sm);
  color: var(--fb-gold);
}
.fb-spot__link {
  display: block;
  width: 100%;
  padding: 10px 12px;
  border-radius: var(--fb-radius-sm);
  background: var(--fb-surface-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.95rem;
  word-break: break-all;
  user-select: all;
}
.fb-spot__devices {
  width: 100%;
}
.fb-spot__devices summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  color: var(--fb-cyan);
  font-weight: 600;
  font-size: var(--fb-text-sm);
}
.fb-spot__list {
  list-style: none;
  margin: 4px 0 8px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.fb-spot__dev {
  width: 100%;
  min-height: 48px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: var(--fb-surface-2);
  color: var(--fb-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.fb-spot__dev.is-on {
  border-color: var(--fb-green);
  box-shadow: 0 0 0 1px var(--fb-green) inset;
}
.fb-spot__dev:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.fb-spot__dev-name {
  flex: 1;
  font-weight: 600;
}
.fb-spot__dev-note {
  font-size: var(--fb-text-xs);
  color: var(--fb-text-muted);
}
.fb-spot__open {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  color: var(--fb-cyan);
  font-weight: 600;
  text-decoration: none;
}
.fb-spot__waiting {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fb-text-sm);
}
.fb-spot__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--fb-green);
  animation: fb-spot-pulse 1.2s ease-in-out infinite;
}
.fb-spot__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
@keyframes fb-spot-pulse {
  50% {
    opacity: 0.3;
  }
}
@media (prefers-reduced-motion: reduce) {
  .fb-spot__dot {
    animation: none;
  }
}
</style>
