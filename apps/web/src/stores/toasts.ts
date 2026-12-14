import { defineStore } from 'pinia'
import { ref } from 'vue'

export type ToastKind = 'info' | 'success' | 'error' | 'warning'

export interface Toast {
  id: number
  kind: ToastKind
  message: string
}

const DEFAULT_TIMEOUT: Record<ToastKind, number> = {
  info: 3200,
  success: 2600,
  warning: 4200,
  error: 4800,
}

/** Short, non-blocking notices (aria-live). At most 3 visible; duplicates are collapsed. */
export const useToastStore = defineStore('toasts', () => {
  const toasts = ref<Toast[]>([])
  let nextId = 1
  const timers = new Map<number, ReturnType<typeof setTimeout>>()

  function dismiss(id: number): void {
    toasts.value = toasts.value.filter((t) => t.id !== id)
    const timer = timers.get(id)
    if (timer) clearTimeout(timer)
    timers.delete(id)
  }

  function push(kind: ToastKind, message: string, timeoutMs = DEFAULT_TIMEOUT[kind]): number {
    const existing = toasts.value.find((t) => t.message === message && t.kind === kind)
    if (existing) return existing.id
    const id = nextId++
    toasts.value = [...toasts.value.slice(-2), { id, kind, message }]
    timers.set(
      id,
      setTimeout(() => dismiss(id), timeoutMs),
    )
    return id
  }

  return {
    toasts,
    push,
    dismiss,
    info: (m: string) => push('info', m),
    success: (m: string) => push('success', m),
    warning: (m: string) => push('warning', m),
    error: (m: string) => push('error', m),
  }
})
