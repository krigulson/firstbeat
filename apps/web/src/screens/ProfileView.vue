<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import type { AvatarSpec } from '@firstbeat/shared'
import LanguageSwitch from '@/components/LanguageSwitch.vue'
import ProfileEditor from '@/components/ProfileEditor.vue'
import IconButton from '@/design-system/components/IconButton.vue'
import { useIdentityStore } from '@/stores/identity'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const identity = useIdentityStore()

/** Only same-app relative paths are accepted as a redirect target. */
const next = computed(() => {
  const raw = typeof route.query.next === 'string' ? route.query.next : '/'
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : '/'
})

function save(name: string, avatar: AvatarSpec): void {
  identity.setProfile(name, avatar)
  void router.replace(next.value)
}
</script>

<template>
  <main id="main" class="fb-page fb-profile-page">
    <header class="fb-profile-page__top">
      <IconButton icon="arrow-left" :label="t('common.back')" @click="router.back()" />
      <LanguageSwitch />
    </header>
    <h1 class="fb-profile-page__title">{{ t('profile.title') }}</h1>
    <p class="fb-profile-page__sub">{{ t('profile.subtitle') }}</p>
    <ProfileEditor
      :name="identity.name"
      :avatar="identity.avatar"
      :submit-label="identity.hasIdentity ? t('profile.save') : t('common.continue')"
      @save="save"
    />
  </main>
</template>

<style scoped>
.fb-profile-page {
  gap: 10px;
}
.fb-profile-page__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.fb-profile-page__title {
  margin-top: 6px;
  font-size: 1.9rem;
}
.fb-profile-page__sub {
  margin-bottom: 14px;
  color: var(--fb-text-muted);
}
</style>
