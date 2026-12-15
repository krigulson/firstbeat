<script setup lang="ts">
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import { roomCodeFromScan } from '@/lib/format'

const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ code: [code: string] }>()

const { t } = useI18n()
const video = useTemplateRef<HTMLVideoElement>('video')
const error = ref<string | null>(null)
let stream: MediaStream | null = null
let timer: ReturnType<typeof setInterval> | null = null

function stop(): void {
  if (timer) clearInterval(timer)
  timer = null
  stream?.getTracks().forEach((tr) => tr.stop())
  stream = null
}

async function start(): Promise<void> {
  error.value = null
  const Detector = window.BarcodeDetector
  if (!Detector || !navigator.mediaDevices?.getUserMedia) {
    error.value = t('landing.scanCameraError')
    return
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
  } catch {
    error.value = t('landing.scanCameraError')
    return
  }
  const el = video.value
  if (!el || !open.value) {
    stop()
    return
  }
  el.srcObject = stream
  await el.play().catch(() => undefined)
  const detector = new Detector({ formats: ['qr_code'] })
  let busy = false
  timer = setInterval(async () => {
    if (busy || !video.value || video.value.readyState < 2) return
    busy = true
    try {
      const codes = await detector.detect(video.value)
      for (const c of codes) {
        const code = roomCodeFromScan(c.rawValue)
        if (code) {
          stop()
          open.value = false
          emit('code', code)
          return
        }
        error.value = t('landing.scanInvalid')
      }
    } catch {
      // transient detection errors are ignored
    } finally {
      busy = false
    }
  }, 250)
}

watch(open, (o) => {
  if (o) void start()
  else stop()
})

onBeforeUnmount(stop)
</script>

<template>
  <BottomSheet v-model:open="open" :title="t('landing.scanTitle')">
    <div class="fb-scan">
      <video ref="video" class="fb-scan__video" playsinline muted aria-hidden="true" />
      <div class="fb-scan__frame" aria-hidden="true" />
    </div>
    <p v-if="error" class="fb-scan__error" role="alert">{{ error }}</p>
  </BottomSheet>
</template>

<style scoped>
.fb-scan {
  position: relative;
  width: 100%;
  aspect-ratio: 1;
  max-height: 60vh;
  max-height: 60dvh;
  border-radius: var(--fb-radius-md);
  overflow: hidden;
  background: #000;
}
.fb-scan__video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.fb-scan__frame {
  position: absolute;
  inset: 18%;
  border-radius: 18px;
  border: 3px solid rgba(255, 79, 219, 0.9);
  box-shadow:
    0 0 0 999px rgba(11, 8, 20, 0.45),
    0 0 24px rgba(255, 79, 219, 0.6);
}
.fb-scan__error {
  margin-top: 12px;
  color: #ff9cae;
}
</style>
