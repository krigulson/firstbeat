<script setup lang="ts">
import type { LiveSettingsPatch } from '@firstbeat/shared'
import { computed, reactive, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppButton from '@/design-system/components/AppButton.vue'
import AppStepper from '@/design-system/components/AppStepper.vue'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import SettingsRow from '@/design-system/components/SettingsRow.vue'
import AppToggle from '@/design-system/components/AppToggle.vue'
import { useSfxStore } from '@/stores/sfx'
import { useBgmStore } from '@/stores/bgm'
import { usePreferencesStore } from '@/stores/preferences'
import { useConfirm } from '@/composables/useConfirm'
import { useRoomStore } from '@/stores/room'

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ leave: []; changeController: [] }>()

const room = useRoomStore()
const sfx = useSfxStore()
const bgm = useBgmStore()
const prefs = usePreferencesStore()
const { t } = useI18n()
const { confirm } = useConfirm()

const inGame = computed(() => {
  const p = room.phase
  return p != null && p !== 'LOBBY' && p !== 'GAME_COMPLETE' && p !== 'ABORTED'
})
const suspended = computed(() => room.phase === 'PAUSED' || room.phase === 'RECOVERING')
const demoMode = computed(() => room.publicState?.settings.playbackMode === 'demo')
const autoDj = computed(() => room.publicState?.settings.djMode === 'auto')
const minRounds = computed(() => Math.max(1, room.publicState?.round?.number ?? 1))

// Timing the host can change mid-game (applies from the next clip / answer / selection on).
type LiveKey = keyof Required<LiveSettingsPatch>
const live = reactive<Record<LiveKey, number>>({
  clipDurationSec: 10,
  answerTimeSec: 15,
  trackSelectionTimeSec: 30,
  rounds: 20,
})
watch(
  () => room.publicState?.settings,
  (s) => {
    if (!s) return
    live.clipDurationSec = s.clipDurationSec
    live.answerTimeSec = s.answerTimeSec
    live.trackSelectionTimeSec = s.trackSelectionTimeSec
    live.rounds = s.rounds
  },
  { immediate: true },
)
function setLive(key: LiveKey, value: number): void {
  live[key] = value
  void room.actions.updateLiveSettings({ [key]: value })
}
const secs = (n: number) => t('common.seconds', { n })

async function pauseOrResume(): Promise<void> {
  open.value = false
  await (suspended.value ? room.actions.resume() : room.actions.pause())
}

async function skip(): Promise<void> {
  open.value = false
  const ok = await confirm({
    title: t('host.skipConfirm'),
    confirmLabel: t('host.skipRound'),
    cancelLabel: t('common.cancel'),
  })
  if (ok) await room.actions.skipRound()
}

async function end(): Promise<void> {
  open.value = false
  const ok = await confirm({
    title: t('host.endConfirm'),
    confirmLabel: t('host.endGame'),
    cancelLabel: t('common.cancel'),
    danger: true,
  })
  if (ok) await room.actions.endGame()
}
</script>

<template>
  <BottomSheet v-model:open="open" :title="room.isHost ? t('host.controls') : t('common.menu')">
    <div class="fb-hostmenu">
      <template v-if="room.isHost && inGame">
        <AppButton
          variant="secondary"
          block
          :icon="suspended ? 'play' : 'pause'"
          @click="pauseOrResume"
        >
          {{ suspended ? t('host.resume') : t('host.pause') }}
        </AppButton>
        <AppButton variant="secondary" block icon="skip" @click="skip">{{
          t('host.skipRound')
        }}</AppButton>
        <AppButton
          v-if="demoMode"
          variant="secondary"
          block
          icon="speaker"
          @click="
            () => {
              open = false
              emit('changeController')
            }
          "
        >
          {{ t('host.changeController') }}
        </AppButton>
        <AppButton variant="secondary" block icon="trophy" @click="end">{{
          t('host.endGame')
        }}</AppButton>
        <section class="fb-hostmenu__timing" :aria-label="t('host.timing')">
          <h3 class="fb-hostmenu__title">{{ t('host.timing') }}</h3>
          <p class="fb-hostmenu__hint">{{ t('host.timingHint') }}</p>
          <SettingsRow icon="equalizer" :label="t('settings.clipLength')">
            <AppStepper
              :model-value="live.clipDurationSec"
              :label="t('settings.clipLength')"
              :min="5"
              :max="30"
              :format="secs"
              @update:model-value="(v: number) => setLive('clipDurationSec', v)"
            />
          </SettingsRow>
          <SettingsRow icon="timer" :label="t('settings.answerTime')">
            <AppStepper
              :model-value="live.answerTimeSec"
              :label="t('settings.answerTime')"
              :min="5"
              :max="60"
              :step="5"
              :format="secs"
              @update:model-value="(v: number) => setLive('answerTimeSec', v)"
            />
          </SettingsRow>
          <SettingsRow v-if="!autoDj" icon="hourglass" :label="t('settings.selectionTime')">
            <AppStepper
              :model-value="live.trackSelectionTimeSec"
              :label="t('settings.selectionTime')"
              :min="10"
              :max="120"
              :step="5"
              :format="secs"
              @update:model-value="(v: number) => setLive('trackSelectionTimeSec', v)"
            />
          </SettingsRow>
          <SettingsRow icon="bars" :label="t('settings.rounds')">
            <AppStepper
              :model-value="live.rounds"
              :label="t('settings.rounds')"
              :min="minRounds"
              :max="50"
              @update:model-value="(v: number) => setLive('rounds', v)"
            />
          </SettingsRow>
        </section>
      </template>
      <AppButton
        v-if="!room.isSpectator && room.publicState?.settings.djMode !== 'auto'"
        variant="secondary"
        block
        icon="list"
        @click="
          () => {
            open = false
            prefs.queueOpen = true
          }
        "
      >
        {{
          room.myQueue.length ? t('queue.openCount', { n: room.myQueue.length }) : t('queue.open')
        }}
      </AppButton>
      <SettingsRow icon="music" :label="t('bgm.phoneToggle')" :hint="t('bgm.phoneHint')">
        <AppToggle
          :model-value="bgm.level > 0"
          :label="t('bgm.phoneToggle')"
          hide-label
          @update:model-value="(v: boolean) => bgm.setLevel(v ? 2 : 0)"
        />
      </SettingsRow>
      <SettingsRow icon="volume" :label="t('sfx.phoneToggle')" :hint="t('sfx.phoneHint')">
        <AppToggle
          :model-value="sfx.enabled"
          :label="t('sfx.phoneToggle')"
          hide-label
          @update:model-value="(v: boolean) => sfx.setEnabled(v)"
        />
      </SettingsRow>
      <AppButton
        variant="ghost"
        block
        icon="logout"
        @click="
          () => {
            open = false
            emit('leave')
          }
        "
      >
        {{ t('lobby.leave') }}
      </AppButton>
    </div>
  </BottomSheet>
</template>

<style scoped>
.fb-hostmenu {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fb-hostmenu__timing {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 6px;
  padding-top: 12px;
  border-top: 1px solid var(--fb-border);
}
.fb-hostmenu__title {
  margin: 0;
  font-size: 1rem;
}
.fb-hostmenu__hint {
  margin: 0 0 4px;
  font-size: 0.85rem;
  opacity: 0.7;
}
</style>
