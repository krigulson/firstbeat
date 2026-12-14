<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { PLAYER_NAME_MAX_LENGTH, type AvatarSpec } from '@firstbeat/shared'
import AppButton from '@/design-system/components/AppButton.vue'
import PlayerAvatar from '@/design-system/components/PlayerAvatar.vue'
import TextField from '@/design-system/components/TextField.vue'
import { AVATAR_EMOJIS, AVATAR_HUES, avatarGradient, randomAvatar } from '@/lib/avatar'
import { cleanName } from '@/stores/identity'

const props = withDefaults(
  defineProps<{ name: string; avatar: AvatarSpec; submitLabel: string; busy?: boolean }>(),
  { busy: false },
)
const emit = defineEmits<{ save: [name: string, avatar: AvatarSpec] }>()

const { t } = useI18n()
const name = ref(props.name)
const avatar = ref<AvatarSpec>({ ...props.avatar })
const error = ref<string | null>(null)

function surprise(): void {
  avatar.value = randomAvatar()
}

function submit(): void {
  const cleaned = cleanName(name.value)
  if (!cleaned) {
    error.value = t('profile.nameRequired')
    return
  }
  error.value = null
  emit('save', cleaned, { ...avatar.value })
}
</script>

<template>
  <form class="fb-profile" novalidate @submit.prevent="submit">
    <div class="fb-profile__preview">
      <PlayerAvatar :avatar="avatar" :size="112" :label="t('profile.preview')" highlight />
      <AppButton variant="secondary" size="sm" icon="dice" @click="surprise">{{ t('profile.randomize') }}</AppButton>
    </div>

    <TextField
      v-model="name"
      :label="t('profile.name')"
      :placeholder="t('profile.namePlaceholder')"
      :maxlength="PLAYER_NAME_MAX_LENGTH"
      autocomplete="nickname"
      autocapitalize="words"
      enterkeyhint="done"
      :error="error"
      icon="user"
    />

    <fieldset class="fb-profile__set">
      <legend class="fb-profile__legend">{{ t('profile.avatar') }}</legend>
      <div class="fb-profile__emojis" role="radiogroup" :aria-label="t('profile.avatar')">
        <button
          v-for="e in AVATAR_EMOJIS"
          :key="e"
          type="button"
          role="radio"
          class="fb-profile__emoji"
          :class="{ 'is-active': avatar.emoji === e }"
          :aria-checked="avatar.emoji === e"
          :aria-label="t('profile.emojiOption', { emoji: e })"
          @click="avatar = { ...avatar, emoji: e }"
        >
          {{ e }}
        </button>
      </div>
    </fieldset>

    <fieldset class="fb-profile__set">
      <legend class="fb-profile__legend">{{ t('profile.color') }}</legend>
      <div class="fb-profile__hues" role="radiogroup" :aria-label="t('profile.color')">
        <button
          v-for="(h, i) in AVATAR_HUES"
          :key="h"
          type="button"
          role="radio"
          class="fb-profile__hue"
          :class="{ 'is-active': avatar.hue === h }"
          :style="{ background: avatarGradient(h) }"
          :aria-checked="avatar.hue === h"
          :aria-label="t('profile.hueOption', { n: i + 1 })"
          @click="avatar = { ...avatar, hue: h }"
        />
      </div>
    </fieldset>

    <AppButton type="submit" variant="primary" size="lg" block :loading="busy">{{ submitLabel }}</AppButton>
  </form>
</template>

<style scoped>
.fb-profile {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.fb-profile__preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}
.fb-profile__set {
  margin: 0;
  padding: 0;
  border: 0;
  min-width: 0;
}
.fb-profile__legend {
  margin-bottom: 10px;
  font-size: var(--fb-text-sm);
  font-weight: 600;
  color: var(--fb-text-muted);
}
.fb-profile__emojis {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(46px, 1fr));
  gap: 6px;
}
.fb-profile__emoji {
  display: grid;
  place-items: center;
  height: 46px;
  border-radius: 12px;
  border: 1px solid transparent;
  background: rgba(36, 28, 61, 0.55);
  font-size: 1.45rem;
  line-height: 1;
}
.fb-profile__emoji.is-active {
  border-color: rgba(167, 139, 250, 0.8);
  background: rgba(123, 92, 255, 0.32);
  box-shadow: 0 0 14px rgba(123, 92, 255, 0.45);
}
.fb-profile__hues {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.fb-profile__hue {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 2px solid transparent;
  box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.15);
}
.fb-profile__hue.is-active {
  border-color: #fff;
  box-shadow: 0 0 0 3px rgba(123, 92, 255, 0.8);
}
</style>
