<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { REACTION_EMOJIS, type ReactionEmoji } from '@firstbeat/shared'
import { useRoomStore } from '@/stores/room'

/** Header button that opens a row of emoji to spam at the room (D-024). */
const room = useRoomStore()
const { t } = useI18n()
const open = ref(false)
let closeTimer: ReturnType<typeof setTimeout> | null = null

/** Closes by itself a while after the last tap. */
function armClose(): void {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = setTimeout(() => (open.value = false), 6_000)
}
function toggle(): void {
  open.value = !open.value
  if (open.value) armClose()
}
function send(emoji: ReactionEmoji): void {
  armClose()
  navigator.vibrate?.(8)
  void room.actions.react(emoji)
}
onBeforeUnmount(() => {
  if (closeTimer) clearTimeout(closeTimer)
})
</script>

<template>
  <div class="fb-rpick">
    <button
      type="button"
      class="fb-rpick__toggle"
      :aria-label="t('reactions.open')"
      :aria-expanded="open"
      data-testid="reactions-toggle"
      @click="toggle"
    >
      <span aria-hidden="true">{{ open ? '✕' : '😊' }}</span>
    </button>
    <div v-if="open" class="fb-rpick__row" role="toolbar" :aria-label="t('reactions.title')">
      <button
        v-for="e in REACTION_EMOJIS"
        :key="e"
        type="button"
        class="fb-rpick__emoji"
        :aria-label="t('reactions.send', { emoji: e })"
        @click="send(e)"
      >
        {{ e }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.fb-rpick {
  position: relative;
}
.fb-rpick__toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.6);
  font-size: 1.25rem;
  line-height: 1;
}
.fb-rpick__row {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 30;
  display: grid;
  grid-template-columns: repeat(4, 48px);
  gap: 6px;
  padding: 8px;
  border-radius: var(--fb-radius-md);
  border: 1px solid var(--fb-border-strong);
  background: rgba(24, 18, 44, 0.96);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
}
.fb-rpick__emoji {
  width: 48px;
  height: 48px;
  border-radius: 12px;
  font-size: 1.7rem;
  line-height: 1;
  background: rgba(167, 139, 250, 0.08);
  transition: transform 0.1s ease;
}
.fb-rpick__emoji:active {
  transform: scale(1.25);
}
</style>
