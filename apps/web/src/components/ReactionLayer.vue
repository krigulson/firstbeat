<script setup lang="ts">
import { computed } from 'vue'
import { useReducedMotion } from '@/composables/useMotion'
import { playerById } from '@/lib/game'
import { useRoomStore, type ShownReaction } from '@/stores/room'

/** Emoji reactions floating up over the screen (D-024). Purely decorative: aria-hidden. */
const props = withDefaults(defineProps<{ size?: 'phone' | 'tv' }>(), { size: 'phone' })

const room = useRoomStore()
const reduced = useReducedMotion()

/** Stable pseudo-random horizontal lane and drift per reaction. */
function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

const items = computed(() =>
  room.reactions.map((r: ShownReaction) => {
    const h = hash(r.key)
    const player = playerById(room.publicState, r.playerId)
    return {
      key: r.key,
      emoji: r.emoji,
      name: props.size === 'tv' ? (player?.name ?? '') : '',
      style: {
        left: `${6 + (h % 86)}%`,
        '--fb-drift': `${((h >> 8) % 60) - 30}px`,
        '--fb-scale': `${0.9 + ((h >> 16) % 40) / 100}`,
      },
    }
  }),
)
</script>

<template>
  <div class="fb-react" :class="[`fb-react--${size}`, { 'fb-react--still': reduced }]" aria-hidden="true">
    <span v-for="r in items" :key="r.key" class="fb-react__item" :style="r.style">
      <span class="fb-react__emoji">{{ r.emoji }}</span>
      <span v-if="r.name" class="fb-react__name">{{ r.name }}</span>
    </span>
  </div>
</template>

<style scoped>
.fb-react {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 40;
}
.fb-react__item {
  position: absolute;
  bottom: 8%;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translateX(-50%);
  animation: fb-react-float 3s cubic-bezier(0.2, 0.7, 0.3, 1) forwards;
  will-change: transform, opacity;
}
.fb-react__emoji {
  font-size: calc(2.2rem * var(--fb-scale, 1));
  line-height: 1;
  filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.35));
}
.fb-react--tv .fb-react__emoji {
  font-size: calc(4.2rem * var(--fb-scale, 1));
}
.fb-react__name {
  margin-top: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(15, 10, 30, 0.6);
  color: var(--fb-text);
  font-size: 1rem;
  font-weight: 600;
  white-space: nowrap;
}
@keyframes fb-react-float {
  0% {
    opacity: 0;
    transform: translate(-50%, 20px) scale(0.6);
  }
  12% {
    opacity: 1;
    transform: translate(-50%, 0) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(calc(-50% + var(--fb-drift, 0px)), -55vh) scale(1.05);
  }
}
/* Reduced motion: appear and fade in place. */
.fb-react--still .fb-react__item {
  animation: fb-react-fade 2.4s ease-out forwards;
}
@keyframes fb-react-fade {
  0%,
  70% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
</style>
