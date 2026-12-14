<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppButton from '@/design-system/components/AppButton.vue'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useRoomStore } from '@/stores/room'

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ leave: []; changeController: [] }>()

const room = useRoomStore()
const { t } = useI18n()
const { confirm } = useConfirm()

const inGame = computed(() => {
  const p = room.phase
  return p != null && p !== 'LOBBY' && p !== 'GAME_COMPLETE' && p !== 'ABORTED'
})
const suspended = computed(() => room.phase === 'PAUSED' || room.phase === 'RECOVERING')
const demoMode = computed(() => room.publicState?.settings.playbackMode === 'demo')

async function pauseOrResume(): Promise<void> {
  open.value = false
  await (suspended.value ? room.actions.resume() : room.actions.pause())
}

async function skip(): Promise<void> {
  open.value = false
  const ok = await confirm({ title: t('host.skipConfirm'), confirmLabel: t('host.skipRound'), cancelLabel: t('common.cancel') })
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
        <AppButton variant="secondary" block :icon="suspended ? 'play' : 'pause'" @click="pauseOrResume">
          {{ suspended ? t('host.resume') : t('host.pause') }}
        </AppButton>
        <AppButton variant="secondary" block icon="skip" @click="skip">{{ t('host.skipRound') }}</AppButton>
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
        <AppButton variant="secondary" block icon="trophy" @click="end">{{ t('host.endGame') }}</AppButton>
      </template>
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
</style>
