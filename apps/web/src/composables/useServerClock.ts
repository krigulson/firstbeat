import { computed, onBeforeUnmount, onMounted, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { useRoomStore } from '@/stores/room'

/**
 * Reactive server time (ms), re-evaluated every `intervalMs` while the component is mounted.
 * Server time = client time + the clock offset estimated from `clock:ping` samples.
 */
export function useServerNow(intervalMs = 100) {
  const room = useRoomStore()
  const now = ref(room.serverNow())
  let timer: ReturnType<typeof setInterval> | null = null
  onMounted(() => {
    now.value = room.serverNow()
    timer = setInterval(() => {
      now.value = room.serverNow()
    }, intervalMs)
  })
  onBeforeUnmount(() => {
    if (timer) clearInterval(timer)
  })
  return now
}

/** Countdown to a server-time deadline. `totalMs` (optional) drives a 0–1 fraction for rings/bars. */
export function useCountdown(
  deadline: MaybeRefOrGetter<number | null | undefined>,
  totalMs?: MaybeRefOrGetter<number | null | undefined>,
  intervalMs = 100,
) {
  const now = useServerNow(intervalMs)
  const remainingMs = computed(() => {
    const d = toValue(deadline)
    return d == null ? 0 : Math.max(0, d - now.value)
  })
  const seconds = computed(() => Math.ceil(remainingMs.value / 1000))
  const fraction = computed(() => {
    const total = toValue(totalMs)
    if (!total || total <= 0) return 0
    return Math.max(0, Math.min(1, remainingMs.value / total))
  })
  return { now, remainingMs, seconds, fraction }
}
