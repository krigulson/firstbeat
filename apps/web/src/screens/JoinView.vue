<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import AppButton from '@/design-system/components/AppButton.vue'
import AppCard from '@/design-system/components/AppCard.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import TextField from '@/design-system/components/TextField.vue'
import { toAppError } from '@/i18n/errors'
import { api } from '@/lib/api'
import { isValidRoomCode, normalizeRoomCode } from '@/lib/format'
import { useIdentityStore } from '@/stores/identity'
import { useSessionsStore } from '@/stores/sessions'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const identity = useIdentityStore()
const sessions = useSessionsStore()

const code = ref(normalizeRoomCode(String(route.params.code ?? '')))
const busy = ref(false)
const error = ref<string | null>(null)
const resuming = ref(false)

const normalized = computed(() => normalizeRoomCode(code.value))

async function join(): Promise<void> {
  if (!isValidRoomCode(normalized.value)) {
    error.value = t('landing.invalidCode')
    return
  }
  if (!identity.hasIdentity) {
    await router.push({ name: 'profile', query: { next: `/join/${normalized.value}` } })
    return
  }
  error.value = null
  busy.value = true
  try {
    const previous = sessions.get(normalized.value, 'player')
    const session = await api.joinRoom(normalized.value, {
      profile: identity.profile,
      ...(previous ? { resumeToken: previous.token } : {}),
    })
    sessions.save(session)
    // push (not replace): browser Back from the room must hit the in-app leave confirmation.
    await router.push({ name: 'room', params: { code: session.code } })
  } catch (e) {
    error.value = toAppError(e).userMessage
  } finally {
    busy.value = false
    resuming.value = false
  }
}

onMounted(() => {
  // A stored session for this room resumes immediately (the room view validates the token).
  if (isValidRoomCode(normalized.value) && sessions.get(normalized.value, 'player') && identity.hasIdentity) {
    resuming.value = true
    void join()
  }
})
</script>

<template>
  <main id="main" class="fb-page fb-join">
    <header class="fb-join__top">
      <IconButton icon="arrow-left" :label="t('common.back')" @click="router.push({ name: 'landing' })" />
      <h1 class="fb-join__title">{{ t('join.title') }}</h1>
      <span class="fb-join__spacer" />
    </header>

    <p v-if="resuming" class="fb-join__resuming" role="status">{{ t('join.resuming') }}</p>

    <form class="fb-join__form" novalidate @submit.prevent="join">
      <TextField
        v-model="code"
        :label="t('landing.codeLabel')"
        :placeholder="t('landing.codePlaceholder')"
        :maxlength="7"
        autocapitalize="characters"
        enterkeyhint="go"
        uppercase
        mono
        icon="qr"
        :error="error"
        :autofocus="!code"
      />

      <AppCard v-if="identity.hasIdentity" padding="sm" class="fb-join__me">
        <PlayerAvatar :avatar="identity.avatar" :size="44" />
        <div class="fb-join__me-text">
          <span class="fb-join__me-label">{{ t('join.as') }}</span>
          <span class="fb-join__me-name">{{ identity.name }}</span>
        </div>
        <RouterLink class="fb-join__change" :to="{ name: 'profile', query: { next: `/join/${normalized}` } }">
          {{ t('join.change') }}
        </RouterLink>
      </AppCard>

      <AppButton type="submit" variant="primary" size="lg" block icon-right="arrow-right" :loading="busy">
        {{ busy ? t('join.joining') : identity.hasIdentity ? t('join.submit') : t('common.continue') }}
      </AppButton>
    </form>
  </main>
</template>

<style scoped>
.fb-join {
  gap: 18px;
}
.fb-join__top {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fb-join__title {
  flex: 1;
  text-align: center;
  font-size: 1.3rem;
}
.fb-join__spacer {
  width: 44px;
}
.fb-join__resuming {
  text-align: center;
  color: var(--fb-text-muted);
}
.fb-join__form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 12px;
}
.fb-join__me {
  display: flex;
  align-items: center;
  gap: 12px;
}
.fb-join__me-text {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.fb-join__me-label {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-join__me-name {
  font-weight: 700;
}
.fb-join__change {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 10px;
  color: var(--fb-cyan);
  font-weight: 600;
  text-decoration: none;
}
</style>
