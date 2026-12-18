import { onBeforeUnmount, onMounted, watch } from 'vue'
import type { GameEvent } from '@firstbeat/shared'
import { useRoomStore } from '@/stores/room'
import { useSfxStore, type SfxDevice } from '@/stores/sfx'

/**
 * Game events and the 3-2-1 countdown → sound effects on this device (D-024). Like the visual
 * effects, sounds are hints: a missed event never matters.
 */
export function useGameSounds(device: SfxDevice) {
  const room = useRoomStore()
  const sfx = useSfxStore()
  let off: (() => void) | null = null
  let timers: Array<ReturnType<typeof setTimeout>> = []

  function handle(e: GameEvent): void {
    switch (e.type) {
      case 'dj_assigned':
        sfx.play('dj')
        break
      case 'track_locked':
        sfx.play('lock')
        break
      case 'buzz_accepted':
        sfx.play('buzz')
        break
      case 'answer_result':
        sfx.play(e.points > 0 ? 'correct' : 'wrong')
        break
      case 'steal_opened':
        sfx.play('steal')
        break
      case 'round_revealed':
        sfx.play('reveal')
        break
      case 'answer_vote_result':
        sfx.play(e.accepted ? 'voteYes' : 'voteNo')
        break
      case 'streak':
        sfx.play('streak', 300)
        break
      case 'game_finished':
        sfx.play('fanfare')
        break
      default:
        break
    }
  }

  function clearTimers(): void {
    for (const timer of timers) clearTimeout(timer)
    timers = []
  }

  /** Ticks at 3, 2, 1 seconds before the countdown deadline, and "go" at it. */
  function scheduleCountdown(deadline: number): void {
    clearTimers()
    const end = room.toClientTime(deadline)
    const now = Date.now()
    for (const [before, name] of [[3000, 'tick'], [2000, 'tick'], [1000, 'tick'], [0, 'go']] as const) {
      const at = end - before - now
      if (at >= -60) timers.push(setTimeout(() => sfx.play(name), Math.max(0, at)))
    }
  }

  watch(
    () => (room.phase === 'COUNTDOWN' ? (room.publicState?.deadline ?? null) : null),
    (deadline) => {
      if (deadline != null) scheduleCountdown(deadline)
      else clearTimers()
    },
  )

  onMounted(() => {
    sfx.init(device)
    off = room.onGameEvent(handle)
  })
  onBeforeUnmount(() => {
    off?.()
    clearTimers()
  })
}
