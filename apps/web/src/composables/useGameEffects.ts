import { onBeforeUnmount, onMounted } from 'vue'
import type { GameEvent } from '@firstbeat/shared'
import { HAPTICS, celebrate, haptic } from '@/design-system/effects'
import { t, te } from '@/i18n'
import { playerById } from '@/lib/game'
import { useRoomStore } from '@/stores/room'
import { useToastStore } from '@/stores/toasts'

/**
 * Transient `game:event` hints → haptics, confetti and notices. Snapshots remain the source of
 * truth: missing an event never breaks a screen.
 */
export function useGameEffects(options: { haptics?: boolean } = {}) {
  const room = useRoomStore()
  const toasts = useToastStore()
  const allowHaptics = options.haptics ?? true
  let off: (() => void) | null = null

  function name(id: string): string {
    return playerById(room.publicState, id)?.name ?? ''
  }

  function handle(e: GameEvent): void {
    const me = room.participantId
    switch (e.type) {
      case 'buzz_accepted':
        if (allowHaptics && room.role === 'player') haptic(e.playerId === me ? HAPTICS.win : HAPTICS.lose)
        break
      case 'answer_result':
        if (allowHaptics && e.playerId === me) haptic(e.points > 0 ? HAPTICS.correct : HAPTICS.wrong)
        if (e.points > 0 && e.playerId === me) celebrate('burst')
        break
      // game_finished: the results screen fires its own confetti on mount (also after a reconnect).
      case 'streak':
        toasts.info(t('notices.streak', { name: name(e.playerId), n: e.count }))
        break
      case 'host_changed':
        toasts.info(t('notices.host_changed', { name: name(e.playerId) }))
        break
      case 'player_left': {
        // The player may already be gone from the snapshot; only announce when we know the name.
        const who = name(e.playerId)
        if (e.playerId !== me && who) toasts.info(t(e.reason === 'kicked' ? 'notices.player_kicked' : 'notices.player_left', { name: who }))
        break
      }
      case 'notice': {
        const key = `notices.${e.key}`
        if (te(key)) toasts.info(t(key, e.params))
        break
      }
      default:
        break
    }
  }

  onMounted(() => {
    off = room.onGameEvent(handle)
  })
  onBeforeUnmount(() => off?.())
}
