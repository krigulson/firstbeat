import { computed } from 'vue'
import { useRoomStore } from '@/stores/room'
import { useServerNow } from './useServerClock'

/**
 * Clip progress from the PUBLIC playback position: `positionMs` at `updatedAt` (server time),
 * extrapolated while the status is 'playing'. Never reads any hidden track data.
 */
export function useClipProgress() {
  const room = useRoomStore()
  const now = useServerNow(100)
  const durationMs = computed(() => room.round?.clipDurationMs ?? 0)
  const positionMs = computed(() => {
    const pb = room.round?.playback
    if (!pb) return 0
    const live = pb.status === 'playing' ? Math.max(0, now.value - pb.updatedAt) : 0
    return Math.min(durationMs.value, Math.max(0, pb.positionMs + live))
  })
  const fraction = computed(() => (durationMs.value > 0 ? positionMs.value / durationMs.value : 0))
  const playing = computed(() => room.round?.playback.status === 'playing')
  return { positionMs, durationMs, fraction, playing }
}
