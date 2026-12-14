import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  PLAYER_NAME_MAX_LENGTH,
  sanitizeDisplayText,
  type AvatarSpec,
  type PlayerProfileInput,
} from '@firstbeat/shared'
import { DEFAULT_LOCALE, isAppLocale, setLocale as applyLocale, type AppLocale } from '@/i18n'
import { isAvatarSpec, randomAvatar } from '@/lib/avatar'
import { isRecord, readJson, writeJson } from '@/lib/storage'

export const IDENTITY_STORAGE_KEY = 'firstbeat:identity:v1'

interface StoredIdentity {
  name: string
  avatar: AvatarSpec
  locale: AppLocale
}

function isStoredIdentity(value: unknown): value is StoredIdentity {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    isAvatarSpec(value.avatar) &&
    isAppLocale(value.locale)
  )
}

export function cleanName(raw: string): string {
  return sanitizeDisplayText(raw).slice(0, PLAYER_NAME_MAX_LENGTH)
}

/** The local player's profile (name, generated avatar, UI language), persisted on this device. */
export const useIdentityStore = defineStore('identity', () => {
  const stored = readJson(IDENTITY_STORAGE_KEY, isStoredIdentity)

  const name = ref(stored?.name ?? '')
  const avatar = ref<AvatarSpec>(stored?.avatar ?? randomAvatar())
  const locale = ref<AppLocale>(stored?.locale ?? DEFAULT_LOCALE)

  const hasIdentity = computed(() => cleanName(name.value).length > 0)
  const profile = computed<PlayerProfileInput>(() => ({ name: cleanName(name.value), avatar: { ...avatar.value } }))

  function persist(): void {
    writeJson(IDENTITY_STORAGE_KEY, { name: name.value, avatar: avatar.value, locale: locale.value })
  }

  function setProfile(nextName: string, nextAvatar: AvatarSpec): void {
    name.value = cleanName(nextName)
    avatar.value = { ...nextAvatar }
    persist()
  }

  function setLocale(next: AppLocale): void {
    locale.value = next
    persist()
  }

  watch(locale, (l) => applyLocale(l), { immediate: true })

  return { name, avatar, locale, hasIdentity, profile, setProfile, setLocale }
})
