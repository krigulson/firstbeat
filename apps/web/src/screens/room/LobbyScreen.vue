<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { MIN_PLAYERS_TO_START, type AvatarSpec, type PublicPlayer, type RoomPlaylist, type RoomSettings } from '@firstbeat/shared'
import ProfileEditor from '@/components/ProfileEditor.vue'
import SettingsForm from '@/components/SettingsForm.vue'
import SettingsSummary from '@/components/SettingsSummary.vue'
import AppButton from '@/design-system/components/AppButton.vue'
import AppCard from '@/design-system/components/AppCard.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import PlayerList from '@/design-system/components/PlayerList.vue'
import QrCode from '@/design-system/components/QrCode.vue'
import { useConfirm } from '@/composables/useConfirm'
import { joinUrl } from '@/lib/format'
import { useIdentityStore } from '@/stores/identity'
import { useProvidersStore } from '@/stores/providers'
import { useRoomStore } from '@/stores/room'
import { useToastStore } from '@/stores/toasts'
import { api } from '@/lib/api'
import { useServerInfoStore } from '@/stores/server-info'
import { useSessionsStore } from '@/stores/sessions'
import { useSpotifyStore } from '@/stores/spotify'
import AudioUnlockCard from './AudioUnlockCard.vue'
import ControllerPickerSheet from './ControllerPickerSheet.vue'
import SpotifyConnectCard from './SpotifyConnectCard.vue'
import TvCastButtons from './TvCastButtons.vue'
import TvHelpSheet from './TvHelpSheet.vue'

const emit = defineEmits<{ leave: [] }>()

const room = useRoomStore()
const identity = useIdentityStore()
const providers = useProvidersStore()
const toasts = useToastStore()
const spotify = useSpotifyStore()
const { t } = useI18n()
const { confirm } = useConfirm()

const state = computed(() => room.publicState!)
const serverInfo = useServerInfoStore()
void serverInfo.load()
const url = computed(() => joinUrl(state.value.code, serverInfo.shareOrigin))
const settingsOpen = ref(false)
const pickerOpen = ref(false)
const profileOpen = ref(false)
const tvHelpOpen = ref(false)
const selected = ref<PublicPlayer | null>(null)
const draft = ref<RoomSettings | null>(null)
const starting = ref(false)
const savingSettings = ref(false)

void providers.load()

/** The room's Spotify playlists (host only; never in the public state). */
const draftPlaylists = ref<RoomPlaylist[]>([])
const hostToken = () => (room.code ? (useSessionsStore().get(room.code, 'player')?.token ?? null) : null)

watch(settingsOpen, (open) => {
  if (!open) return
  draft.value = structuredClone(state.value.settings)
  const token = hostToken()
  if (room.isHost && spotifyEnabled.value && token) {
    api
      .roomPlaylists(token)
      .then((res) => (draftPlaylists.value = res.playlists))
      .catch(() => (draftPlaylists.value = []))
  }
})

const host = computed(() => room.host)
const playbackMode = computed(() => state.value.settings.playbackMode)
const setup = computed(() => state.value.playbackSetup)
const controllerName = computed(() => {
  const c = setup.value.controller
  if (c?.kind !== 'participant') return null
  if (c.id === room.participantId) return t('playbackSetup.thisDevice')
  const tvIndex = (state.value.spectators ?? []).findIndex((s) => s.id === c.id)
  return tvIndex >= 0 ? t('playbackSetup.tvDevice', { n: tvIndex + 1 }) : c.name
})
const blockers = computed(() => (state.value.canStart.ok ? [] : state.value.canStart.blockers))
/** Spotify setup is offered only when the server has Spotify gameplay switched on. */
const spotifyEnabled = computed(() => providers.mode('spotify')?.available === true)

async function share(): Promise<void> {
  const data = { title: t('lobby.shareTitle'), text: t('lobby.shareText', { code: state.value.code }), url: url.value }
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share(data)
      return
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
    }
  }
  await copyLink()
}

async function copyLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(url.value)
    toasts.success(t('lobby.linkCopied'))
  } catch {
    toasts.info(url.value)
  }
}

async function start(): Promise<void> {
  starting.value = true
  try {
    await room.actions.startGame()
  } finally {
    starting.value = false
  }
}

async function saveSettings(): Promise<void> {
  if (!draft.value) return
  savingSettings.value = true
  try {
    const token = hostToken()
    if (spotifyEnabled.value && token && draft.value.playbackMode === 'spotify') {
      await api.setRoomPlaylists(token, draft.value.songSource === 'playlists' ? draftPlaylists.value : [])
    }
    const res = await room.actions.updateSettings(draft.value)
    if (res.ok) {
      toasts.success(t('settings.saved'))
      settingsOpen.value = false
    }
  } finally {
    savingSettings.value = false
  }
}

function onSelect(p: PublicPlayer): void {
  if (p.id === room.participantId) {
    profileOpen.value = true
    return
  }
  if (room.isHost) selected.value = p
}

async function makeHost(p: PublicPlayer): Promise<void> {
  selected.value = null
  await room.actions.transferHost(p.id)
}

async function kick(p: PublicPlayer): Promise<void> {
  selected.value = null
  const ok = await confirm({
    title: t('lobby.kickConfirm', { name: p.name }),
    confirmLabel: t('lobby.kick'),
    cancelLabel: t('common.cancel'),
    danger: true,
  })
  if (ok) await room.actions.kick(p.id)
}

async function makeController(p: PublicPlayer): Promise<void> {
  selected.value = null
  await room.actions.setPlaybackController(p.id)
}

async function saveProfile(name: string, avatar: AvatarSpec): Promise<void> {
  identity.setProfile(name, avatar)
  const res = await room.actions.updateProfile({ name, avatar })
  if (res.ok) profileOpen.value = false
}
</script>

<template>
  <div class="fb-lobby">
    <header class="fb-lobby__top">
      <IconButton icon="arrow-left" :label="t('lobby.leave')" @click="emit('leave')" />
      <p class="fb-lobby__code">
        {{ t('lobby.room') }} <strong class="fb-num">{{ state.code }}</strong>
      </p>
      <IconButton icon="share" :label="t('common.share')" @click="share" />
    </header>

    <h1 class="fb-lobby__name">
      <span>{{ state.settings.roomName }}</span>
      <AppIcon class="fb-lobby__note" name="music" :size="24" />
    </h1>

    <div class="fb-lobby__meta">
      <span class="fb-lobby__count">
        <AppIcon name="users" :size="20" />
        {{ t('common.players', { n: state.players.length }, state.players.length) }}
      </span>
      <span class="fb-lobby__mode" :class="`is-${playbackMode}`">
        <span class="fb-lobby__mode-dot"><AppIcon :name="playbackMode === 'manual' ? 'speaker' : playbackMode === 'spotify' ? 'radio' : 'sparkles'" :size="14" /></span>
        {{ t(`playbackModes.${playbackMode}`) }}
      </span>
    </div>

    <AppCard padding="none" class="fb-lobby__players">
      <PlayerList
        :players="state.players"
        :me-id="room.participantId"
        interactive
        :selectable-ids="room.isHost ? null : room.participantId ? [room.participantId] : []"
        @select="onSelect"
      />
    </AppCard>

    <AppCard class="fb-lobby__invite" padding="md">
      <QrCode :value="url" :size="112" :alt="t('lobby.qrAlt', { code: state.code })" />
      <div class="fb-lobby__invite-text">
        <p class="fb-lobby__invite-title">{{ t('lobby.invite') }}</p>
        <p class="fb-lobby__invite-code fb-num">{{ state.code }}</p>
        <p class="fb-lobby__invite-hint">{{ t('lobby.inviteHint') }}</p>
        <AppButton variant="secondary" size="sm" icon="copy" @click="copyLink">{{ t('lobby.copyLink') }}</AppButton>
      </div>
    </AppCard>

    <AppCard class="fb-lobby__sound" padding="md">
      <div class="fb-lobby__sound-head">
        <AppIcon name="speaker" :size="20" />
        <span>{{ t('playbackSetup.title') }}</span>
        <AppPill :tone="setup.status === 'ready' ? 'success' : setup.status === 'unavailable' ? 'danger' : 'gold'" size="sm">
          {{
            setup.status === 'ready'
              ? t('playbackSetup.statusReady')
              : setup.status === 'unavailable'
                ? t('playbackSetup.statusUnavailable')
                : t('playbackSetup.statusNotReady')
          }}
        </AppPill>
      </div>
      <template v-if="playbackMode === 'spotify'">
        <p class="fb-lobby__sound-text">{{ t('spotify.inUse') }}</p>
      </template>
      <template v-else-if="playbackMode === 'manual'">
        <p class="fb-lobby__sound-text">{{ t('playbackSetup.manualReady') }}</p>
        <p class="fb-lobby__sound-tip">{{ t('playbackSetup.manualTip') }}</p>
      </template>
      <template v-else-if="playbackMode === 'demo'">
        <p class="fb-lobby__sound-text">
          {{ controllerName ? t('playbackSetup.demoController', { name: controllerName }) : t('playbackSetup.demoNoController') }}
        </p>
        <AudioUnlockCard v-if="room.isPlaybackController" />
        <p v-else class="fb-lobby__sound-tip">{{ t('playbackSetup.demoLabel') }}</p>
        <AppButton v-if="room.isHost" variant="secondary" size="sm" icon="swap" @click="pickerOpen = true">
          {{ t('playbackSetup.demoPick') }}
        </AppButton>
      </template>
      <SpotifyConnectCard v-if="room.isHost && spotifyEnabled" />
      <TvCastButtons v-if="room.isHost" />
      <div class="fb-lobby__tvrow">
        <RouterLink class="fb-lobby__tv" :to="{ name: 'tv', params: { code: state.code } }" target="_blank">
          <AppIcon name="tv" :size="16" />
          {{ (state.spectators?.length ?? state.spectatorCount) > 0 ? t('lobby.tvConnected') : t('lobby.openTv') }}
        </RouterLink>
        <button type="button" class="fb-lobby__tvhelp" data-testid="tv-help" @click="tvHelpOpen = true">
          <AppIcon name="info" :size="16" />{{ t('tvHelp.link') }}
        </button>
      </div>
    </AppCard>

    <div class="fb-lobby__bar">
      <template v-if="room.isHost">
        <ul v-if="blockers.length" class="fb-lobby__blockers" aria-live="polite">
          <li v-for="b in blockers" :key="b">
            <AppIcon name="info" :size="16" />
            {{ t(`lobby.blockers.${b}`, { n: MIN_PLAYERS_TO_START }) }}
          </li>
        </ul>
        <AppButton variant="primary" size="lg" block :disabled="!state.canStart.ok" :loading="starting" @click="start">
          {{ starting ? t('lobby.starting') : t('lobby.start') }}
        </AppButton>
      </template>
      <p v-else class="fb-lobby__waiting" role="status">
        <span class="fb-lobby__waiting-dot" aria-hidden="true" />
        {{ t('lobby.waitingForHost', { name: host?.name ?? t('common.host') }) }}
      </p>
      <AppButton variant="ghost" icon="settings" block @click="settingsOpen = true">{{ t('lobby.settings') }}</AppButton>
    </div>

    <BottomSheet v-model:open="settingsOpen" :title="t('settings.title')" size="tall">
      <template v-if="room.isHost && draft">
        <SettingsForm v-model="draft" v-model:playlists="draftPlaylists" :spotify-connected="spotify.connected" />
      </template>
      <template v-else>
        <p class="fb-lobby__readonly">{{ t('settings.readOnly') }}</p>
        <SettingsSummary :settings="state.settings" />
      </template>
      <template v-if="room.isHost" #footer>
        <AppButton variant="primary" block :loading="savingSettings" @click="saveSettings">{{ t('common.save') }}</AppButton>
      </template>
    </BottomSheet>

    <BottomSheet
      :open="!!selected"
      :title="selected ? t('lobby.playerActions', { name: selected.name }) : ''"
      @update:open="(o: boolean) => !o && (selected = null)"
    >
      <div v-if="selected" class="fb-lobby__actions">
        <AppButton variant="secondary" block icon="crown" @click="makeHost(selected)">{{ t('lobby.makeHost') }}</AppButton>
        <AppButton v-if="playbackMode === 'demo'" variant="secondary" block icon="speaker" @click="makeController(selected)">
          {{ t('lobby.makeController') }}
        </AppButton>
        <AppButton variant="danger" block icon="logout" @click="kick(selected)">{{ t('lobby.kick') }}</AppButton>
      </div>
    </BottomSheet>

    <BottomSheet v-model:open="profileOpen" :title="t('lobby.editProfile')">
      <ProfileEditor :name="identity.name" :avatar="identity.avatar" :submit-label="t('profile.save')" @save="saveProfile" />
    </BottomSheet>

    <ControllerPickerSheet v-model:open="pickerOpen" />
    <TvHelpSheet v-model:open="tvHelpOpen" :code="state.code" />
  </div>
</template>

<style scoped>
.fb-lobby {
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
}
.fb-lobby__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fb-lobby__code {
  font-size: 1.02rem;
}
.fb-lobby__code strong {
  font-family: var(--fb-font-display);
  letter-spacing: 0.04em;
}
.fb-lobby__name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1.45rem;
  line-height: 1.2;
}
.fb-lobby__note {
  color: var(--fb-magenta);
  filter: drop-shadow(0 0 8px rgba(255, 79, 219, 0.6));
}
.fb-lobby__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--fb-text-muted);
}
.fb-lobby__count,
.fb-lobby__mode {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.fb-lobby__mode-dot {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  color: #fff;
  background: linear-gradient(135deg, #22c55e, #00b8d4);
}
.fb-lobby__mode.is-demo .fb-lobby__mode-dot {
  background: linear-gradient(135deg, #7b5cff, #ff4fdb);
}
.fb-lobby__invite {
  display: flex;
  align-items: center;
  gap: 16px;
}
.fb-lobby__invite-text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
}
.fb-lobby__invite-title {
  font-weight: 700;
}
.fb-lobby__invite-code {
  font-family: var(--fb-font-display);
  font-size: 1.8rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  line-height: 1.1;
}
.fb-lobby__invite-hint {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
  margin-bottom: 4px;
}
.fb-lobby__sound {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}
.fb-lobby__sound-head {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  font-weight: 700;
}
.fb-lobby__sound-head span:nth-child(2) {
  flex: 1;
}
.fb-lobby__sound-text {
  font-weight: 500;
}
.fb-lobby__sound-tip {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-lobby__tvrow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 16px;
}
.fb-lobby__tvhelp {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--fb-text-muted);
  font: inherit;
  font-size: var(--fb-text-sm);
  cursor: pointer;
}
.fb-lobby__tv {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  color: var(--fb-cyan);
  font-weight: 600;
  font-size: var(--fb-text-sm);
  text-decoration: none;
}
.fb-lobby__bar {
  position: sticky;
  bottom: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: auto -20px 0;
  padding: 14px 20px calc(var(--fb-safe-bottom) + 6px);
  background: linear-gradient(180deg, rgba(11, 8, 20, 0), var(--fb-bg) 22px);
}
.fb-lobby__blockers {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 6px;
}
.fb-lobby__blockers li {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fb-text-sm);
  color: #ffd27a;
}
.fb-lobby__waiting {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 56px;
  padding: 0 16px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(27, 21, 48, 0.7);
  color: var(--fb-text-muted);
  text-align: center;
}
.fb-lobby__waiting-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--fb-magenta);
  box-shadow: 0 0 10px var(--fb-magenta);
  animation: fb-pulse-soft 1.4s ease-in-out infinite;
}
.fb-lobby__readonly {
  margin-bottom: 8px;
  color: var(--fb-text-muted);
  font-size: var(--fb-text-sm);
}
.fb-lobby__actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>
