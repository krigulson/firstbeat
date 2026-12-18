<script setup lang="ts">
/**
 * Renders the screen for the current phase × role, purely from the room store's snapshots.
 * Used by the live room (RoomView) and by the dev screen gallery (fixtures).
 */
import { computed, ref, type Component } from 'vue'
import { useRoomStore } from '@/stores/room'
import AnsweringScreen from './AnsweringScreen.vue'
import BuzzLockedScreen from './BuzzLockedScreen.vue'
import ControllerPickerSheet from './ControllerPickerSheet.vue'
import CountdownScreen from './CountdownScreen.vue'
import DjAnnounceScreen from './DjAnnounceScreen.vue'
import FinalResultsScreen from './FinalResultsScreen.vue'
import GameHeader from './GameHeader.vue'
import HostMenuSheet from './HostMenuSheet.vue'
import LeaderboardSheet from './LeaderboardSheet.vue'
import ListeningScreen from './ListeningScreen.vue'
import LobbyScreen from './LobbyScreen.vue'
import PreparingScreen from './PreparingScreen.vue'
import RevealScreen from './RevealScreen.vue'
import RoundCompleteScreen from './RoundCompleteScreen.vue'
import SessionEndedScreen from './SessionEndedScreen.vue'
import SuspendedScreen from './SuspendedScreen.vue'
import TrackSelectionScreen from './TrackSelectionScreen.vue'
import ValidationScreen from './ValidationScreen.vue'
import WaitingForAnswerScreen from './WaitingForAnswerScreen.vue'
import WaitingForDjScreen from './WaitingForDjScreen.vue'
import ReactionLayer from '@/components/ReactionLayer.vue'
import QueueSheet from './QueueSheet.vue'

const emit = defineEmits<{ leave: []; home: [] }>()

const room = useRoomStore()
const menuOpen = ref(false)
const boardOpen = ref(false)
const pickerOpen = ref(false)

type StageScreen =
  | 'lobby'
  | 'announce'
  | 'pick'
  | 'waitDj'
  | 'preparing'
  | 'countdown'
  | 'listening'
  | 'locked'
  | 'answering'
  | 'waitAnswer'
  | 'validation'
  | 'reveal'
  | 'roundComplete'
  | 'final'
  | 'suspended'
  | 'aborted'

const screen = computed<StageScreen | null>(() => {
  const s = room.publicState
  if (!s) return null
  switch (s.phase) {
    case 'LOBBY':
      return 'lobby'
    case 'DJ_SELECTION':
      return 'announce'
    case 'TRACK_SELECTION':
      return room.isDj ? 'pick' : 'waitDj'
    case 'PREPARING_PLAYBACK':
      return 'preparing'
    case 'COUNTDOWN':
      return 'countdown'
    case 'LISTENING':
    case 'STEAL':
      return 'listening'
    case 'BUZZ_LOCKED':
      return 'locked'
    case 'ANSWERING':
      return room.privateState?.answer && s.round?.answeringPlayerId === room.participantId
        ? 'answering'
        : 'waitAnswer'
    case 'ANSWER_VALIDATION':
      return 'validation'
    case 'TRACK_REVEAL':
      return 'reveal'
    case 'ROUND_COMPLETE':
      return 'roundComplete'
    case 'GAME_COMPLETE':
      return 'final'
    case 'PAUSED':
    case 'RECOVERING':
      return 'suspended'
    case 'ABORTED':
      return 'aborted'
  }
  return null
})

const SCREENS: Record<Exclude<StageScreen, 'aborted' | 'lobby' | 'final'>, Component> = {
  announce: DjAnnounceScreen,
  pick: TrackSelectionScreen,
  waitDj: WaitingForDjScreen,
  preparing: PreparingScreen,
  countdown: CountdownScreen,
  listening: ListeningScreen,
  locked: BuzzLockedScreen,
  answering: AnsweringScreen,
  waitAnswer: WaitingForAnswerScreen,
  validation: ValidationScreen,
  reveal: RevealScreen,
  roundComplete: RoundCompleteScreen,
  suspended: SuspendedScreen,
}

const showHeader = computed(() => {
  const s = screen.value
  return s != null && !['lobby', 'announce', 'answering', 'final', 'aborted', 'pick'].includes(s)
})
const showCategory = computed(
  () => screen.value !== 'roundComplete' && screen.value !== 'suspended',
)
</script>

<template>
  <div class="fb-stage" :data-screen="screen">
    <GameHeader
      v-if="showHeader"
      :show-category="showCategory"
      @menu="menuOpen = true"
      @leaderboard="boardOpen = true"
    />
    <div class="fb-stage__body">
      <Transition name="fb-screen" mode="out-in">
        <LobbyScreen v-if="screen === 'lobby'" key="lobby" @leave="emit('leave')" />
        <FinalResultsScreen v-else-if="screen === 'final'" key="final" @leave="emit('leave')" />
        <SessionEndedScreen
          v-else-if="screen === 'aborted'"
          key="aborted"
          kind="aborted"
          @home="emit('home')"
        />
        <component :is="SCREENS[screen]" v-else-if="screen" :key="screen" />
      </Transition>
    </div>
    <HostMenuSheet
      v-model:open="menuOpen"
      @leave="emit('leave')"
      @change-controller="pickerOpen = true"
    />
    <LeaderboardSheet v-model:open="boardOpen" />
    <ControllerPickerSheet v-model:open="pickerOpen" />
    <QueueSheet />
    <ReactionLayer size="phone" />
  </div>
</template>

<style scoped>
.fb-stage {
  display: flex;
  flex-direction: column;
  gap: 18px;
  flex: 1;
  min-height: 0;
}
.fb-stage__body {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
}
.fb-stage__body > * {
  flex: 1;
}
</style>
