<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import FbLogo from '@/design-system/components/FbLogo.vue'
import type { IconName } from '@/design-system/icons'

const props = defineProps<{
  kind: 'kicked' | 'room_closed' | 'left' | 'replaced' | 'unauthorized' | 'aborted'
}>()
defineEmits<{ home: []; useHere: []; rejoin: [] }>()

const { t } = useI18n()
const copy = computed<{ icon: IconName; title: string; body: string }>(() => {
  switch (props.kind) {
    case 'replaced':
      return { icon: 'phone', title: t('session.replaced'), body: t('session.replacedHint') }
    case 'unauthorized':
      return { icon: 'lock', title: t('session.invalid'), body: t('session.invalidHint') }
    case 'aborted':
      return { icon: 'logout', title: t('session.aborted'), body: t('session.endedHint') }
    default:
      return { icon: props.kind === 'kicked' ? 'x-circle' : 'logout', title: t(`session.${props.kind}`), body: t('session.endedHint') }
  }
})
</script>

<template>
  <section class="fb-ended" role="alert">
    <FbLogo :size="56" />
    <span class="fb-ended__icon"><AppIcon :name="copy.icon" :size="32" /></span>
    <h1 class="fb-ended__title">{{ copy.title }}</h1>
    <p class="fb-ended__body">{{ copy.body }}</p>
    <div class="fb-ended__actions">
      <AppButton v-if="kind === 'replaced'" variant="primary" size="lg" block @click="$emit('useHere')">{{ t('session.useHere') }}</AppButton>
      <AppButton v-if="kind === 'unauthorized'" variant="primary" size="lg" block @click="$emit('rejoin')">{{ t('join.submit') }}</AppButton>
      <AppButton :variant="kind === 'replaced' || kind === 'unauthorized' ? 'secondary' : 'primary'" size="lg" block @click="$emit('home')">
        {{ t('common.toStart') }}
      </AppButton>
    </div>
  </section>
</template>

<style scoped>
.fb-ended {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  text-align: center;
}
.fb-ended__icon {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  margin-top: 16px;
  border-radius: 50%;
  background: rgba(167, 139, 250, 0.16);
  color: var(--fb-text);
}
.fb-ended__title {
  font-size: 1.7rem;
}
.fb-ended__body {
  color: var(--fb-text-muted);
  max-width: 34ch;
}
.fb-ended__actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  margin-top: 14px;
}
</style>
