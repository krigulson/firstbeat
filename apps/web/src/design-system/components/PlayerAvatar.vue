<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AvatarSpec } from '@firstbeat/shared'
import { avatarGradient } from '@/lib/avatar'
import AppIcon from './AppIcon.vue'

const props = withDefaults(
  defineProps<{
    avatar: AvatarSpec
    size?: number
    /** null = don't show a presence dot. */
    online?: boolean | null
    crown?: boolean
    dj?: boolean
    highlight?: boolean
    /** Accessible name; omitted = decorative (the name is shown next to it). */
    label?: string
  }>(),
  { size: 44, online: null, crown: false, dj: false, highlight: false, label: undefined },
)

const { t } = useI18n()
const style = computed(() => ({
  width: `${props.size}px`,
  height: `${props.size}px`,
  background: avatarGradient(props.avatar.hue),
  fontSize: `${Math.round(props.size * 0.5)}px`,
}))
const badgeSize = computed(() => Math.max(14, Math.round(props.size * 0.34)))
</script>

<template>
  <span
    class="fb-avatar"
    :class="{ 'fb-avatar--highlight': highlight, 'fb-avatar--offline': online === false }"
    :style="style"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : 'true'"
  >
    <span class="fb-avatar__emoji">{{ avatar.emoji }}</span>
    <span
      v-if="crown"
      class="fb-avatar__crown"
      :style="{ width: `${badgeSize}px`, height: `${badgeSize}px` }"
      :title="t('common.host')"
    >
      <AppIcon name="crown" :size="Math.round(badgeSize * 0.8)" />
    </span>
    <span v-if="dj" class="fb-avatar__dj" :style="{ fontSize: `${Math.min(15, Math.max(9, Math.round(size * 0.2)))}px` }">DJ</span>
    <span
      v-if="online !== null"
      class="fb-avatar__dot"
      :class="online ? 'is-online' : 'is-offline'"
      :style="{ width: `${Math.max(10, size * 0.26)}px`, height: `${Math.max(10, size * 0.26)}px` }"
    />
  </span>
</template>

<style scoped>
.fb-avatar {
  position: relative;
  flex: none;
  display: inline-grid;
  place-items: center;
  border-radius: 50%;
  box-shadow:
    inset 0 0 0 2px rgba(255, 255, 255, 0.18),
    0 4px 14px rgba(0, 0, 0, 0.35);
  line-height: 1;
}
.fb-avatar--highlight {
  box-shadow:
    inset 0 0 0 2px rgba(255, 255, 255, 0.3),
    0 0 0 3px rgba(123, 92, 255, 0.85),
    0 0 22px rgba(255, 79, 219, 0.45);
}
.fb-avatar--offline .fb-avatar__emoji {
  filter: grayscale(0.7);
  opacity: 0.6;
}
.fb-avatar__emoji {
  transform: translateY(2%);
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.25));
}
.fb-avatar__crown {
  position: absolute;
  top: -12%;
  right: -10%;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #2a1d0a;
  color: var(--fb-gold);
  box-shadow: 0 0 10px rgba(255, 176, 32, 0.55);
}
.fb-avatar__dj {
  position: absolute;
  bottom: -10%;
  left: 50%;
  transform: translateX(-50%);
  padding: 1px 6px;
  border-radius: 999px;
  background: linear-gradient(90deg, #00b8d4, #7b5cff);
  color: #fff;
  font-weight: 800;
  letter-spacing: 0.04em;
  box-shadow: 0 0 10px rgba(0, 229, 255, 0.45);
}
.fb-avatar__dot {
  position: absolute;
  right: 0;
  bottom: 0;
  border-radius: 50%;
  border: 2px solid var(--fb-bg);
}
.fb-avatar__dot.is-online {
  background: var(--fb-green);
  box-shadow: 0 0 8px rgba(34, 197, 94, 0.7);
}
.fb-avatar__dot.is-offline {
  background: #6b6485;
}
</style>
