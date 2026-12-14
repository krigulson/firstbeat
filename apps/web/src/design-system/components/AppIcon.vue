<script setup lang="ts">
import { computed } from 'vue'
import { ICONS, type IconDefinition, type IconName } from '../icons'

const props = withDefaults(
  defineProps<{
    name: IconName
    size?: number | string
    /** Accessible label; when omitted the icon is decorative (aria-hidden). */
    label?: string
    strokeWidth?: number
  }>(),
  { size: 24, label: undefined, strokeWidth: 2 },
)

const def = computed<IconDefinition>(() => ICONS[props.name])
const px = computed(() => (typeof props.size === 'number' ? `${props.size}px` : props.size))
</script>

<template>
  <svg
    class="fb-icon"
    viewBox="0 0 24 24"
    :width="px"
    :height="px"
    :fill="def.filled ? 'currentColor' : 'none'"
    :stroke="def.filled ? 'none' : 'currentColor'"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : 'true'"
    focusable="false"
  >
    <template v-for="(node, i) in def.nodes" :key="i">
      <path v-if="node.tag === 'path'" :d="node.d" />
      <circle v-else-if="node.tag === 'circle'" :cx="node.cx" :cy="node.cy" :r="node.r" />
      <rect v-else :x="node.x" :y="node.y" :width="node.width" :height="node.height" :rx="node.rx" />
    </template>
  </svg>
</template>

<style scoped>
.fb-icon {
  flex: none;
  display: inline-block;
  vertical-align: middle;
}
</style>
