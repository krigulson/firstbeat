<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { PRODUCT_TAGLINE } from '@firstbeat/shared'
import LanguageSwitch from '@/components/LanguageSwitch.vue'
import ProviderSheet from '@/components/ProviderSheet.vue'
import QrScannerSheet from '@/components/QrScannerSheet.vue'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import FbLogo from '@/design-system/components/FbLogo.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import TextField from '@/design-system/components/TextField.vue'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/format'
import { useIdentityStore } from '@/stores/identity'
import { useProvidersStore } from '@/stores/providers'

const { t } = useI18n()
const router = useRouter()
const identity = useIdentityStore()
const providers = useProvidersStore()

const code = ref('')
const codeError = ref<string | null>(null)
const scannerOpen = ref(false)
const providersOpen = ref(false)
const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices

onMounted(() => void providers.load())

const musicSummary = computed(() => {
  if (providers.status === 'error') return t('providers.offline')
  if (!providers.info) return t('providers.loading')
  const parts: string[] = []
  if (providers.mode('manual')?.available) parts.push(t('providers.manualSummary'))
  if (providers.mode('demo')?.available) parts.push(t('playbackModes.demo'))
  return parts.join(' · ')
})

function join(): void {
  const normalized = normalizeRoomCode(code.value)
  if (!isValidRoomCode(normalized)) {
    codeError.value = t('landing.invalidCode')
    return
  }
  codeError.value = null
  void router.push({ name: 'join', params: { code: normalized } })
}

function onScanned(scanned: string): void {
  void router.push({ name: 'join', params: { code: scanned } })
}
</script>

<template>
  <main id="main" class="fb-page fb-landing">
    <header class="fb-landing__top">
      <RouterLink v-if="identity.hasIdentity" class="fb-landing__me" :to="{ name: 'profile', query: { next: '/' } }">
        <PlayerAvatar :avatar="identity.avatar" :size="32" />
        <span class="fb-landing__me-name">{{ identity.name }}</span>
        <span class="fb-sr-only">{{ t('profile.edit') }}</span>
      </RouterLink>
      <span v-else />
      <LanguageSwitch />
    </header>

    <section class="fb-landing__hero">
      <FbLogo :size="84" label="FIRSTBEAT" />
      <p class="fb-landing__wordmark" aria-hidden="true">FIRST<span>BEAT</span></p>
      <h1 class="fb-landing__tagline">{{ PRODUCT_TAGLINE }}</h1>
      <p class="fb-landing__subtitle">{{ t('app.subtitle') }}</p>
    </section>

    <AppButton variant="primary" size="lg" block icon-right="plus" @click="router.push({ name: 'create' })">
      {{ t('landing.createRoom') }}
    </AppButton>

    <section class="fb-landing__join" aria-labelledby="join-title">
      <h2 id="join-title" class="fb-landing__join-title">{{ t('landing.joinTitle') }}</h2>
      <form class="fb-landing__code" novalidate @submit.prevent="join">
        <TextField
          v-model="code"
          class="fb-landing__code-field"
          :label="t('landing.codeLabel')"
          hide-label
          :placeholder="t('landing.codePlaceholder')"
          :maxlength="7"
          autocapitalize="characters"
          enterkeyhint="go"
          uppercase
          mono
          :error="codeError"
        />
        <IconButton
          class="fb-landing__go"
          icon="arrow-right"
          variant="primary"
          :size="52"
          :label="t('landing.join')"
          @click="join"
        />
      </form>
      <AppButton v-if="canScan" variant="secondary" block icon="qr" @click="scannerOpen = true">
        {{ t('landing.scanQr') }}
      </AppButton>
      <p v-else class="fb-landing__hint">
        <AppIcon name="qr" :size="18" />
        {{ t('landing.scanHint') }}
      </p>
    </section>

    <button type="button" class="fb-landing__music" @click="providersOpen = true">
      <span class="fb-landing__music-icon"><AppIcon name="music" :size="20" /></span>
      <span class="fb-landing__music-text">
        <span class="fb-landing__music-title">{{ t('providers.title') }}</span>
        <span class="fb-landing__music-sub">{{ musicSummary }}</span>
      </span>
      <AppIcon class="fb-landing__music-chev" name="chevron-right" :size="20" />
    </button>

    <RouterLink class="fb-landing__tv" :to="{ name: 'tv' }">
      <AppIcon name="tv" :size="18" />
      {{ t('landing.tvMode') }}
    </RouterLink>

    <QrScannerSheet v-model:open="scannerOpen" @code="onScanned" />
    <ProviderSheet v-model:open="providersOpen" />
  </main>
</template>

<style scoped>
.fb-landing {
  gap: 18px;
}
.fb-landing__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
}
.fb-landing__me {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 12px 0 6px;
  border-radius: 999px;
  border: 1px solid var(--fb-border);
  background: rgba(20, 15, 36, 0.6);
  color: var(--fb-text);
  text-decoration: none;
  font-weight: 600;
  font-size: 0.9rem;
  max-width: 60%;
}
.fb-landing__me-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fb-landing__hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 8px 0 10px;
}
.fb-landing__wordmark {
  margin-top: 18px;
  font-family: var(--fb-font-display);
  font-weight: 700;
  font-size: 2.3rem;
  letter-spacing: 0.02em;
  line-height: 1;
}
.fb-landing__wordmark span {
  background: linear-gradient(100deg, #9b6bff 0%, #c25cf5 50%, #ff4fdb 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.fb-landing__tagline {
  margin-top: 26px;
  font-size: 1.85rem;
  font-weight: 500;
  letter-spacing: 0;
}
.fb-landing__subtitle {
  margin-top: 6px;
  color: var(--fb-text-muted);
}
.fb-landing__join {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 6px;
}
.fb-landing__join-title {
  text-align: center;
  font-size: 1.3rem;
  font-weight: 600;
}
.fb-landing__code {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.fb-landing__code-field {
  flex: 1;
}
.fb-landing__go {
  border-radius: var(--fb-radius-sm);
}
.fb-landing__hint {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-landing__music {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 60px;
  margin-top: 4px;
  padding: 10px 14px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(27, 21, 48, 0.6);
  color: var(--fb-text);
  text-align: left;
}
.fb-landing__music:hover {
  background: rgba(36, 28, 61, 0.8);
}
.fb-landing__music-icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: linear-gradient(135deg, #22c55e, #00b8d4);
  color: #fff;
  flex: none;
}
.fb-landing__music-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.fb-landing__music-title {
  font-weight: 600;
}
.fb-landing__music-sub {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-landing__music-chev {
  color: var(--fb-text-muted);
}
.fb-landing__tv {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  margin-top: auto;
  color: var(--fb-text-muted);
  text-decoration: none;
  font-size: 0.92rem;
  font-weight: 600;
}
.fb-landing__tv:hover {
  color: var(--fb-text);
}
</style>
