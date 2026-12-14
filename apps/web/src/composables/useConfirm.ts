import { shallowRef } from 'vue'

export interface ConfirmRequest {
  title: string
  body?: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  resolve: (ok: boolean) => void
}

/** Single global confirm dialog (rendered by ConfirmDialog.vue in App.vue). */
const current = shallowRef<ConfirmRequest | null>(null)

export function useConfirm() {
  function confirm(opts: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
    current.value?.resolve(false)
    return new Promise<boolean>((resolve) => {
      current.value = {
        ...opts,
        resolve: (ok) => {
          current.value = null
          resolve(ok)
        },
      }
    })
  }
  return { current, confirm }
}
