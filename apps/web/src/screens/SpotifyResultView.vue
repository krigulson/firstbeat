<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import FbLogo from '@/design-system/components/FbLogo.vue'
import { normalizeRoomCode } from '@/lib/format'
import { useSessionsStore } from '@/stores/sessions'

/**
 * End of the Spotify sign-in (the server redirects here after the OAuth callback). Often this runs
 * in a browser on the server computer while the host plays on their phone: then there is no room
 * session here and the page just says "go back to your phone".
 */
const route = useRoute()
const router = useRouter()
const sessions = useSessionsStore()
const { t } = useI18n()

const result = computed(() => {
  const r = String(route.params.result ?? '')
  return r === 'connected' || r === 'expired' ? r : 'error'
})
const roomCode = computed(() => (typeof route.query.room === 'string' ? normalizeRoomCode(route.query.room) : ''))

onMounted(() => {
  if (result.value !== 'connected') return
  // A sign-in popup: the lobby that opened it notices the connection itself.
  if (window.opener) {
    window.close()
    return
  }
  // This browser is the host's own device: go straight back to the room.
  if (roomCode.value && sessions.get(roomCode.value, 'player')) {
    void router.replace({ name: 'room', params: { code: roomCode.value }, query: { spotify: 'connected' } })
    return
  }
  // A sign-in popup (or a tab the lobby opened) closes itself; the lobby already shows "connected".
  // Browsers ignore this for tabs the user opened by hand; then the message below stays.
  window.close()
})
</script>

<template>
  <main id="main" class="fb-page fb-spres" role="status">
    <FbLogo :size="56" />
    <span class="fb-spres__icon" :class="`is-${result}`">
      <AppIcon :name="result === 'connected' ? 'check-circle' : 'alert'" :size="32" />
    </span>
    <h1 class="fb-spres__title">{{ t(`spotify.result.${result}Title`) }}</h1>
    <p class="fb-spres__body">{{ t(`spotify.result.${result}Body`) }}</p>
    <AppButton variant="secondary" size="lg" block @click="router.replace({ name: 'landing' })">{{ t('common.toStart') }}</AppButton>
  </main>
</template>

<style scoped>
.fb-spres {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  text-align: center;
  max-width: 420px;
  margin: 0 auto;
  padding: 24px;
}
.fb-spres__icon {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  margin-top: 16px;
  border-radius: 50%;
  background: var(--fb-surface-2);
  color: var(--fb-gold);
}
.fb-spres__icon.is-connected {
  color: var(--fb-green);
}
.fb-spres__title {
  font-size: var(--fb-text-xl);
}
.fb-spres__body {
  color: var(--fb-text-muted);
  margin-bottom: 12px;
}
</style>
