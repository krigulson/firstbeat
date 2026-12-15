<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppButton from '@/design-system/components/AppButton.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import BottomSheet from '@/design-system/components/BottomSheet.vue'
import TextField from '@/design-system/components/TextField.vue'
import { useRoomStore } from '@/stores/room'
import { useServerInfoStore } from '@/stores/server-info'
import { useToastStore } from '@/stores/toasts'
import { useTvStore } from '@/stores/tv'

/**
 * How to get TV mode onto a real TV. A web page cannot start AirPlay or Chromecast for itself, so
 * this explains the system features that can (and opens the TV window to send).
 */
const props = defineProps<{ code: string }>()
const open = defineModel<boolean>('open', { default: false })
const { t } = useI18n()
const serverInfo = useServerInfoStore()
void serverInfo.load()

const tvPath = computed(() => `/tv/${props.code}`)
const tvAddress = computed(() => `${serverInfo.shareOrigin.replace(/^https?:\/\//, '')}/tv`)

const room = useRoomStore()
const tv = useTvStore()
const toasts = useToastStore()
const manualHost = ref('')

async function addTv(): Promise<void> {
  if (await tv.add(manualHost.value)) {
    manualHost.value = ''
    toasts.success(t('tvCast.added'))
  } else {
    toasts.error(t('tvCast.addFailed'))
  }
}

function openTvWindow(): void {
  window.open(tvPath.value, 'firstbeat-tv', 'popup=yes,width=1280,height=720')
}
</script>

<template>
  <BottomSheet v-model:open="open" :title="t('tvHelp.title')">
    <p class="fb-tvh__intro">{{ t('tvHelp.intro') }}</p>
    <AppButton variant="primary" block icon="tv" data-testid="open-tv-window" @click="openTvWindow">{{ t('tvHelp.openWindow') }}</AppButton>

    <section v-if="room.isHost && tv.enabled" class="fb-tvh__opt">
      <h3><AppIcon name="tv" :size="18" />{{ t('tvCast.helpTitle') }}</h3>
      <p>{{ t('tvCast.helpBody') }}</p>
      <p v-if="!tv.searching && !tv.devices.length">{{ t('tvCast.none') }}</p>
      <AppButton variant="secondary" size="sm" icon="refresh" :loading="tv.searching" @click="tv.load(true)">{{ t('tvCast.search') }}</AppButton>
      <form class="fb-tvh__add" @submit.prevent="addTv">
        <TextField v-model="manualHost" :label="t('tvCast.ipLabel')" placeholder="192.168.1.20" inputmode="decimal" :maxlength="15" />
        <AppButton type="submit" variant="ghost" size="sm" :disabled="manualHost.trim().length < 7">{{ t('tvCast.add') }}</AppButton>
      </form>
      <p>{{ t('tvCast.ipHint') }}</p>
    </section>

    <section class="fb-tvh__opt">
      <h3><AppIcon name="tv" :size="18" />{{ t('tvHelp.airplayTitle') }}</h3>
      <ol>
        <li>{{ t('tvHelp.airplay1') }}</li>
        <li>{{ t('tvHelp.airplay2') }}</li>
        <li>{{ t('tvHelp.airplay3') }}</li>
      </ol>
      <p class="fb-tvh__warn">{{ t('tvHelp.airplayWarn') }}</p>
    </section>

    <section class="fb-tvh__opt">
      <h3><AppIcon name="phone" :size="18" />{{ t('tvHelp.ipadTitle') }}</h3>
      <p>{{ t('tvHelp.ipad') }}</p>
    </section>

    <section class="fb-tvh__opt">
      <h3><AppIcon name="wifi" :size="18" />{{ t('tvHelp.castTitle') }}</h3>
      <p>{{ t('tvHelp.cast') }}</p>
    </section>

    <section class="fb-tvh__opt">
      <h3><AppIcon name="globe" :size="18" />{{ t('tvHelp.browserTitle') }}</h3>
      <p>{{ t('tvHelp.browser') }}</p>
      <code class="fb-tvh__addr">{{ tvAddress }}</code>
      <p>{{ t('tvHelp.browserCode', { code }) }}</p>
    </section>
  </BottomSheet>
</template>

<style scoped>
.fb-tvh__intro {
  color: var(--fb-text-muted);
  margin-bottom: 14px;
}
.fb-tvh__opt {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.fb-tvh__opt h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fb-text-md);
}
.fb-tvh__opt ol {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.fb-tvh__opt p,
.fb-tvh__opt li {
  color: var(--fb-text-muted);
  font-size: var(--fb-text-sm);
}
.fb-tvh__add {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}
.fb-tvh__add > :first-child {
  flex: 1;
}
.fb-tvh__warn {
  color: var(--fb-gold) !important;
}
.fb-tvh__addr {
  display: block;
  padding: 10px 12px;
  border-radius: var(--fb-radius-sm);
  background: var(--fb-surface-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  user-select: all;
}
</style>
