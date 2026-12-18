import { onBeforeUnmount, onMounted, watch } from 'vue'
import type { GamePhase } from '@firstbeat/shared'
import { useBgmStore, type BgmDevice } from '@/stores/bgm'
import { useRoomStore } from '@/stores/room'

/** Phases with background music: between songs only (the game's own song plays in the others). */
export const BGM_PHASES: ReadonlySet<GamePhase> = new Set<GamePhase>([
  'LOBBY',
  'DJ_SELECTION',
  'TRACK_SELECTION',
  'PREPARING_PLAYBACK',
  'GAME_COMPLETE',
])

/** Plays the background music on this device whenever the game is between songs (D-024). */
export function useBackgroundMusic(device: BgmDevice) {
  const room = useRoomStore()
  const bgm = useBgmStore()

  // While paused / recovering, the phase underneath decides.
  const effectivePhase = () => {
    const s = room.publicState
    if (!s) return null
    return s.phase === 'PAUSED' || s.phase === 'RECOVERING' ? s.suspendedPhase : s.phase
  }

  watch(effectivePhase, (phase) => bgm.setWanted(phase != null && BGM_PHASES.has(phase)))

  onMounted(() => {
    bgm.init(device)
    const phase = effectivePhase()
    bgm.setWanted(phase != null && BGM_PHASES.has(phase))
  })
  onBeforeUnmount(() => bgm.dispose())
}
