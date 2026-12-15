<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppButton from '@/design-system/components/AppButton.vue'
import AppCard from '@/design-system/components/AppCard.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import LeaderboardList from '@/design-system/components/LeaderboardList.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useRoomStore } from '@/stores/room'
import { useSpotifyStore } from '@/stores/spotify'
import AudioUnlockCard from './AudioUnlockCard.vue'
import ControllerPickerSheet from './ControllerPickerSheet.vue'

withDefaults(defineProps<{ readonly?: boolean }>(), { readonly: false })

const room = useRoomStore()
const { t } = useI18n()
const { confirm } = useConfirm()
const pickerOpen = ref(false)
const busy = ref(false)

const paused = computed(() => room.phase === 'PAUSED')
const reason = computed(() => room.publicState?.recoveryReason ?? null)
const resumes = computed(() => room.publicState?.suspendedPhase ?? null)
const playbackIssue = computed(() => reason.value === 'playback_controller_lost' || reason.value === 'playback_error')
const isDemo = computed(() => room.publicState?.settings.playbackMode === 'demo')
const SPOTIFY_ERRORS = new Set([
  'no_device',
  'premium_required',
  'not_authorized',
  'unsupported_track',
  'playback_not_confirmed',
  'rate_limited',
  'provider_error',
  'provider_unavailable',
  'forbidden',
  'bad_request',
  'spotify_unavailable',
  'network_error',
  'picked_device_missing',
])
/** Server-side Spotify playback failed: tell the host why (no track data in these codes). */
const spotifyError = computed(() => {
  if (room.publicState?.settings.playbackMode !== 'spotify' || !playbackIssue.value) return null
  const code = room.round?.playback.errorCode
  return code && SPOTIFY_ERRORS.has(code) ? code : null
})

async function resume(): Promise<void> {
  busy.value = true
  try {
    await room.actions.resume()
  } finally {
    busy.value = false
  }
}

/** The host's chosen Spotify device vanished: switch to automatic (the active device) and retry. */
async function useAutoDevice(): Promise<void> {
  busy.value = true
  try {
    await useSpotifyStore().selectDevice(null)
    await room.actions.resume()
  } finally {
    busy.value = false
  }
}

async function skip(): Promise<void> {
  const ok = await confirm({ title: t('host.skipConfirm'), confirmLabel: t('host.skipRound'), cancelLabel: t('common.cancel') })
  if (ok) await room.actions.skipRound()
}
</script>

<template>
  <section class="fb-susp">
    <AppCard :tone="paused ? 'accent' : 'gold'" padding="lg" class="fb-susp__card" role="status" aria-live="polite">
      <span class="fb-susp__icon" :class="{ 'is-paused': paused }">
        <AppIcon :name="paused ? 'pause' : 'alert'" :size="34" />
      </span>
      <h1 class="fb-susp__title">{{ paused ? t('suspended.paused') : t('suspended.recovering') }}</h1>
      <p class="fb-susp__body">
        {{ paused ? t('suspended.pausedHint') : reason ? t(`suspended.reasons.${reason}`) : t('suspended.waitingForHost') }}
      </p>
      <p v-if="spotifyError" class="fb-susp__body" data-testid="spotify-error">{{ t(`spotify.playbackErrors.${spotifyError}`) }}</p>
      <p v-if="resumes" class="fb-susp__resumes">{{ t('suspended.willResume', { phase: t(`phases.${resumes}`) }) }}</p>

      <AudioUnlockCard v-if="isDemo && room.isPlaybackController && playbackIssue" />

      <div v-if="room.isHost && !readonly" class="fb-susp__actions">
        <AppButton variant="primary" size="lg" block icon="play" :loading="busy" @click="resume">{{ t('host.resume') }}</AppButton>
        <AppButton v-if="spotifyError === 'picked_device_missing'" variant="secondary" block icon="speaker" :loading="busy" @click="useAutoDevice">
          {{ t('spotify.useAutoDevice') }}
        </AppButton>
        <AppButton v-if="isDemo && playbackIssue" variant="secondary" block icon="speaker" @click="pickerOpen = true">
          {{ t('host.changeController') }}
        </AppButton>
        <AppButton variant="secondary" block icon="skip" @click="skip">{{ t('host.skipRound') }}</AppButton>
      </div>
      <p v-else-if="!readonly" class="fb-susp__wait">{{ t('suspended.waitingForHost') }}</p>
    </AppCard>

    <AppCard v-if="room.publicState" padding="sm">
      <LeaderboardList :players="room.publicState.players" :me-id="room.participantId" :limit="5" size="sm" />
    </AppCard>

    <ControllerPickerSheet v-model:open="pickerOpen" />
  </section>
</template>

<style scoped>
.fb-susp {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
}
.fb-susp__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  text-align: center;
}
.fb-susp__icon {
  display: grid;
  place-items: center;
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: rgba(255, 176, 32, 0.18);
  color: var(--fb-gold);
}
.fb-susp__icon.is-paused {
  background: rgba(123, 92, 255, 0.3);
  color: var(--fb-text);
}
.fb-susp__title {
  font-size: 1.6rem;
}
.fb-susp__body {
  color: var(--fb-text-muted);
}
.fb-susp__resumes {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-susp__actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  margin-top: 8px;
}
.fb-susp__wait {
  color: var(--fb-text-muted);
}
</style>
