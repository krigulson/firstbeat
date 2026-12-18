<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  CRITERION_IDS,
  DJ_ROTATION_RULES,
  PLAYBACK_MODES,
  ROOM_NAME_MAX_LENGTH,
  type CriterionId,
  type PlaybackMode,
  type RoomPlaylist,
  type RoomSettings,
} from '@firstbeat/shared'
import PlaylistPicker from './PlaylistPicker.vue'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import AppSegmented from '@/design-system/components/AppSegmented.vue'
import AppSelect from '@/design-system/components/AppSelect.vue'
import AppStepper from '@/design-system/components/AppStepper.vue'
import AppToggle from '@/design-system/components/AppToggle.vue'
import SettingsRow from '@/design-system/components/SettingsRow.vue'
import TextField from '@/design-system/components/TextField.vue'
import { providerReasonMessage } from '@/i18n/errors'
import { CRITERION_ICONS } from '@/lib/game'
import { useProvidersStore } from '@/stores/providers'
import CategoryPicker from './CategoryPicker.vue'

const model = defineModel<RoomSettings>({ required: true })
/** The host's own Spotify playlists when the song source is "playlists" (kept off the public state). */
const playlists = defineModel<RoomPlaylist[]>('playlists', { default: () => [] })

const props = withDefaults(
  defineProps<{
    showRoomName?: boolean
    disabled?: boolean
    /** The room has a connected Spotify account. */ spotifyConnected?: boolean
  }>(),
  { showRoomName: true, disabled: false, spotifyConnected: false },
)

const { t } = useI18n()
const providers = useProvidersStore()
const showAdvanced = ref(false)

/** Two-way binding for one top-level setting (keeps the v-model object immutable). */
function field<K extends keyof RoomSettings>(key: K) {
  return computed<RoomSettings[K]>({
    get: () => model.value[key],
    set: (v) => {
      model.value = { ...model.value, [key]: v }
    },
  })
}

const roomName = field('roomName')
const categoryIds = field('categoryIds')
const rounds = field('rounds')
const answerTimeSec = field('answerTimeSec')
const trackSelectionTimeSec = field('trackSelectionTimeSec')
const djRotation = field('djRotation')
/** Auto DJ: the game picks every song and everyone guesses. Needs playback no player operates. */
const autoDjAllowed = computed(() => model.value.playbackMode !== 'manual')
const autoDj = computed<boolean>({
  get: () => model.value.djMode === 'auto',
  set: (on) => {
    model.value = { ...model.value, djMode: on && autoDjAllowed.value ? 'auto' : 'players' }
  },
})
/** Songs from the room's categories or from the host's own Spotify playlists (Spotify only). */
const playlistsAvailable = computed(
  () => model.value.playbackMode === 'spotify' && props.spotifyConnected,
)
const songSource = field('songSource')
const songSourceOptions = computed(() => [
  { value: 'categories' as const, label: t('songSource.categories') },
  { value: 'playlists' as const, label: t('songSource.playlists') },
])
const usePlaylists = computed(
  () => playlistsAvailable.value && model.value.songSource === 'playlists',
)
const autoDjHint = computed(() =>
  !autoDjAllowed.value
    ? t('settings.autoDjNeedsPlayback')
    : usePlaylists.value
      ? t('settings.autoDjHintPlaylists')
      : t('settings.autoDjHint'),
)
const validationMode = field('validationMode')
const answerStyle = field('answerStyle')
const answerStyleOptions = computed(() => [
  { value: 'type' as const, label: t('answerStyles.type') },
  { value: 'aloud' as const, label: t('answerStyles.aloud') },
])
const yearTolerance = field('yearTolerance')
const stealingEnabled = field('stealingEnabled')
const rebuzzAfterWrong = field('rebuzzAfterWrong')
const wrongAnswerPenalty = field('wrongAnswerPenalty')
const randomClipStart = field('randomClipStart')

const CLIP_PRESETS = [10, 15, 20] as const
const isPresetClip = (sec: number) => (CLIP_PRESETS as readonly number[]).includes(sec)
/** "Custom" stays selected while its stepper passes a preset value (else 5–9 s were unreachable). */
const customClip = ref(!isPresetClip(model.value.clipDurationSec))
watch(
  () => model.value.clipDurationSec,
  (sec) => {
    if (!isPresetClip(sec)) customClip.value = true
  },
)
const clipChoice = computed<number | 'custom'>({
  get: () => (customClip.value ? 'custom' : model.value.clipDurationSec),
  set: (v) => {
    customClip.value = v === 'custom'
    model.value = { ...model.value, clipDurationSec: v === 'custom' ? 25 : v }
  },
})
const clipSec = field('clipDurationSec')
const clipOptions = computed(() => [
  ...CLIP_PRESETS.map((v) => ({
    value: v as number | 'custom',
    label: t('common.seconds', { n: v }),
  })),
  { value: 'custom' as const, label: t('settings.clipCustom') },
])

const speedEnabled = computed({
  get: () => model.value.speedBonus.enabled,
  set: (v: boolean) => {
    model.value = { ...model.value, speedBonus: { ...model.value.speedBonus, enabled: v } }
  },
})
const speedMax = computed({
  get: () => model.value.speedBonus.maxPoints,
  set: (v: number) => {
    model.value = { ...model.value, speedBonus: { ...model.value.speedBonus, maxPoints: v } }
  },
})

const enabledCount = computed(
  () => CRITERION_IDS.filter((c) => model.value.criteria[c].enabled).length,
)

function toggleCriterion(id: CriterionId): void {
  const cur = model.value.criteria[id]
  if (cur.enabled && enabledCount.value === 1) return // at least one criterion
  model.value = {
    ...model.value,
    criteria: { ...model.value.criteria, [id]: { ...cur, enabled: !cur.enabled } },
  }
}

function setPoints(id: CriterionId, points: number): void {
  const cur = model.value.criteria[id]
  model.value = { ...model.value, criteria: { ...model.value.criteria, [id]: { ...cur, points } } }
}

const djOptions = computed(() =>
  DJ_ROTATION_RULES.map((r) => ({ value: r, label: t(`djRotation.${r}`) })),
)
const validationOptions = computed(() => [
  { value: 'dj_review' as const, label: t('validationModes.dj_review') },
  { value: 'automatic' as const, label: t('validationModes.automatic') },
])

const playbackModes = computed(() =>
  PLAYBACK_MODES.map((mode) => {
    const info = providers.mode(mode)
    // Spotify is never selectable unless the server says it is available.
    const serverAvailable = info ? info.available : mode !== 'spotify'
    // …and the room's host has connected an account (in the lobby; a new room has none yet).
    const needsConnect = mode === 'spotify' && serverAvailable && !props.spotifyConnected
    const available = serverAvailable && !needsConnect
    const reason = needsConnect
      ? t('spotify.connectInLobby')
      : !available
        ? info
          ? providerReasonMessage(info.unavailableReason)
          : t('playbackModes.spotifyDesc')
        : null
    return { mode, available, reason }
  }),
)

function pickMode(mode: PlaybackMode, available: boolean): void {
  if (!available) return
  // Spotify mode searches Spotify itself; the other modes use the built-in catalog. Manual playback
  // needs a person who plays the song, so it cannot be combined with Auto DJ.
  model.value = {
    ...model.value,
    playbackMode: mode,
    catalogSource: mode === 'spotify' ? 'spotify' : 'builtin',
    djMode: mode === 'manual' ? 'players' : model.value.djMode,
    songSource: mode === 'spotify' ? model.value.songSource : 'categories',
  }
}

const secs = (n: number) => t('common.seconds', { n })
const pts = (n: number) => t('common.pointsShort', { n })
</script>

<template>
  <div class="fb-settings" :class="{ 'is-disabled': disabled }">
    <section v-if="showRoomName" class="fb-settings__block">
      <TextField
        v-model="roomName"
        :label="t('create.roomName')"
        :placeholder="t('create.roomNamePlaceholder')"
        :maxlength="ROOM_NAME_MAX_LENGTH"
        icon="music"
        autocapitalize="sentences"
        :disabled="disabled"
      />
    </section>

    <section class="fb-settings__block">
      <h3 class="fb-settings__h">{{ t('settings.playbackMode') }}</h3>
      <div class="fb-settings__modes" role="radiogroup" :aria-label="t('settings.playbackMode')">
        <button
          v-for="m in playbackModes"
          :key="m.mode"
          type="button"
          role="radio"
          class="fb-settings__mode"
          :class="{ 'is-on': model.playbackMode === m.mode, 'is-off': !m.available }"
          :aria-checked="model.playbackMode === m.mode"
          :aria-disabled="!m.available"
          :disabled="disabled"
          @click="pickMode(m.mode, m.available)"
        >
          <span class="fb-settings__mode-icon" :class="`is-${m.mode}`">
            <AppIcon
              :name="m.mode === 'manual' ? 'speaker' : m.mode === 'demo' ? 'sparkles' : 'radio'"
              :size="20"
            />
          </span>
          <span class="fb-settings__mode-text">
            <span class="fb-settings__mode-title">
              {{ t(`playbackModes.${m.mode}`) }}
              <AppPill v-if="m.mode === 'manual'" tone="success" size="sm">{{
                t('playbackModes.recommended')
              }}</AppPill>
              <AppPill v-else-if="m.mode === 'demo'" tone="muted" size="sm">{{
                t('playbackModes.synthesized')
              }}</AppPill>
            </span>
            <span class="fb-settings__mode-desc">{{
              m.reason ??
              t(
                m.mode === 'spotify'
                  ? 'playbackModes.spotifyDescEnabled'
                  : `playbackModes.${m.mode}Desc`,
              )
            }}</span>
          </span>
          <span class="fb-settings__radio" aria-hidden="true" />
        </button>
      </div>
      <!-- e.g. the Spotify connection on the create screen, right under the music choice -->
      <slot name="music" />
    </section>

    <section v-if="playlistsAvailable" class="fb-settings__block" data-testid="song-source">
      <h3 class="fb-settings__h">{{ t('songSource.title') }}</h3>
      <AppSegmented
        v-model="songSource"
        :label="t('songSource.title')"
        :options="songSourceOptions"
      />
      <PlaylistPicker v-if="usePlaylists" v-model="playlists" :disabled="disabled" />
    </section>

    <section class="fb-settings__block">
      <SettingsRow
        icon="mic"
        :label="t('settings.answerStyle')"
        :hint="t(`answerStyles.${answerStyle}Hint`)"
        stacked
        data-testid="answer-style-row"
      >
        <AppSegmented
          v-model="answerStyle"
          :label="t('settings.answerStyle')"
          :options="answerStyleOptions"
        />
      </SettingsRow>
    </section>

    <section class="fb-settings__block">
      <SettingsRow
        icon="sparkles"
        :label="t('settings.autoDj')"
        :hint="autoDjHint"
        data-testid="auto-dj-row"
      >
        <AppToggle
          v-model="autoDj"
          :label="t('settings.autoDj')"
          hide-label
          :disabled="disabled || !autoDjAllowed"
        />
      </SettingsRow>
    </section>

    <section v-if="!usePlaylists" class="fb-settings__block">
      <h3 class="fb-settings__h">{{ t('create.categories') }}</h3>
      <p class="fb-settings__hint">{{ t('create.categoriesHint', { n: 4 }) }}</p>
      <CategoryPicker v-model="categoryIds" :disabled="disabled" />
    </section>

    <section class="fb-settings__panel">
      <h3 class="fb-settings__panel-title">
        <AppIcon name="settings" :size="24" />
        {{ t('settings.title') }}
      </h3>

      <SettingsRow icon="target" :label="t('settings.gameMode')" stacked>
        <div class="fb-settings__chips" role="group" :aria-label="t('settings.criteria')">
          <button
            v-for="c in CRITERION_IDS"
            :key="c"
            type="button"
            class="fb-settings__chip"
            :class="{ 'is-on': model.criteria[c].enabled }"
            :aria-pressed="model.criteria[c].enabled"
            :disabled="disabled"
            @click="toggleCriterion(c)"
          >
            {{ t(`criteria.${c}`) }}
            <AppIcon v-if="model.criteria[c].enabled" name="check" :size="16" />
          </button>
        </div>
      </SettingsRow>
      <div class="fb-settings__points">
        <template v-for="c in CRITERION_IDS" :key="c">
          <div v-if="model.criteria[c].enabled" class="fb-settings__point-row">
            <AppIcon :name="CRITERION_ICONS[c]" :size="18" />
            <span>{{ t(`criteria.${c}`) }}</span>
            <AppStepper
              :model-value="model.criteria[c].points"
              :label="t('settings.pointsFor', { label: t(`criteria.${c}`) })"
              :min="1"
              :max="50"
              :format="pts"
              :disabled="disabled"
              @update:model-value="(v: number) => setPoints(c, v)"
            />
          </div>
        </template>
      </div>

      <SettingsRow icon="equalizer" :label="t('settings.clipLength')" stacked>
        <AppSegmented
          v-model="clipChoice"
          :label="t('settings.clipLength')"
          :options="clipOptions"
        />
      </SettingsRow>
      <div v-if="clipChoice === 'custom'" class="fb-settings__sub">
        <AppStepper
          v-model="clipSec"
          :label="t('settings.clipLength')"
          :min="5"
          :max="30"
          :format="secs"
          :disabled="disabled"
        />
      </div>

      <SettingsRow icon="bars" :label="t('settings.rounds')">
        <AppStepper
          v-model="rounds"
          :label="t('settings.rounds')"
          :min="1"
          :max="50"
          :disabled="disabled"
        />
      </SettingsRow>

      <SettingsRow v-if="!autoDj" icon="swap" :label="t('settings.djRotation')" stacked>
        <AppSelect
          v-model="djRotation"
          :label="t('settings.djRotation')"
          :options="djOptions"
          :disabled="disabled"
        />
      </SettingsRow>

      <SettingsRow
        icon="check-circle"
        :label="t('settings.stealing')"
        :hint="t('settings.stealingHint')"
      >
        <AppToggle
          v-model="stealingEnabled"
          :label="t('settings.stealing')"
          hide-label
          :disabled="disabled"
        />
      </SettingsRow>

      <SettingsRow
        icon="shuffle"
        :label="t('settings.randomClipStart')"
        :hint="t('settings.randomClipStartHint')"
      >
        <AppToggle
          v-model="randomClipStart"
          :label="t('settings.randomClipStart')"
          hide-label
          :disabled="disabled"
        />
      </SettingsRow>

      <button
        type="button"
        class="fb-settings__more"
        :aria-expanded="showAdvanced"
        @click="showAdvanced = !showAdvanced"
      >
        {{ t('create.advanced') }}
        <AppIcon :name="showAdvanced ? 'chevron-up' : 'chevron-down'" :size="18" />
      </button>

      <div v-if="showAdvanced" class="fb-settings__advanced">
        <SettingsRow icon="timer" :label="t('settings.answerTime')">
          <AppStepper
            v-model="answerTimeSec"
            :label="t('settings.answerTime')"
            :min="5"
            :max="60"
            :step="5"
            :format="secs"
            :disabled="disabled"
          />
        </SettingsRow>
        <SettingsRow icon="hourglass" :label="t('settings.selectionTime')">
          <AppStepper
            v-model="trackSelectionTimeSec"
            :label="t('settings.selectionTime')"
            :min="10"
            :max="120"
            :step="5"
            :format="secs"
            :disabled="disabled"
          />
        </SettingsRow>
        <SettingsRow
          icon="eye"
          :label="t('settings.validationMode')"
          :hint="t(`validationModes.${validationMode}Hint`)"
          stacked
        >
          <AppSegmented
            v-model="validationMode"
            :label="t('settings.validationMode')"
            :options="validationOptions"
          />
        </SettingsRow>
        <SettingsRow
          v-if="model.criteria.year.enabled"
          icon="calendar"
          :label="t('settings.yearTolerance')"
        >
          <AppStepper
            v-model="yearTolerance"
            :label="t('settings.yearTolerance')"
            :min="0"
            :max="5"
            :format="(n: number) => t('settings.yearToleranceValue', { n }, n)"
            :disabled="disabled"
          />
        </SettingsRow>
        <SettingsRow
          v-if="model.stealingEnabled"
          icon="refresh"
          :label="t('settings.rebuzz')"
          :hint="t('settings.rebuzzHint')"
        >
          <AppToggle
            v-model="rebuzzAfterWrong"
            :label="t('settings.rebuzz')"
            hide-label
            :disabled="disabled"
          />
        </SettingsRow>
        <SettingsRow icon="minus" :label="t('settings.penalty')">
          <AppStepper
            v-model="wrongAnswerPenalty"
            :label="t('settings.penalty')"
            :min="0"
            :max="20"
            :format="(n: number) => t('settings.penaltyValue', { n }, n)"
            :disabled="disabled"
          />
        </SettingsRow>
        <SettingsRow
          icon="bolt-outline"
          :label="t('settings.speedBonus')"
          :hint="t('settings.speedBonusHint', { n: speedMax })"
        >
          <AppToggle
            v-model="speedEnabled"
            :label="t('settings.speedBonus')"
            hide-label
            :disabled="disabled"
          />
        </SettingsRow>
        <div v-if="speedEnabled" class="fb-settings__sub">
          <AppStepper
            v-model="speedMax"
            :label="t('settings.speedBonus')"
            :min="1"
            :max="20"
            :format="pts"
            :disabled="disabled"
          />
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.fb-settings {
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.fb-settings.is-disabled {
  pointer-events: none;
  opacity: 0.7;
}
.fb-settings__h {
  font-size: 1.1rem;
  margin-bottom: 4px;
}
.fb-settings__hint {
  margin-bottom: 12px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-settings__panel {
  padding: 18px 16px 8px;
  border-radius: var(--fb-radius-lg);
  border: 1px solid var(--fb-border);
  background: linear-gradient(180deg, rgba(31, 24, 56, 0.85), rgba(22, 17, 40, 0.85));
  box-shadow: var(--fb-shadow-card);
}
.fb-settings__panel-title {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(167, 139, 250, 0.14);
  font-size: 1.3rem;
}
.fb-settings__chips {
  display: flex;
  gap: 8px;
}
.fb-settings__chip {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 8px;
  border-radius: 10px;
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.6);
  color: var(--fb-text-muted);
  font-weight: 600;
  font-size: 0.9rem;
  white-space: nowrap;
}
.fb-settings__chip.is-on {
  color: var(--fb-text);
  border-color: rgba(0, 229, 255, 0.45);
  background: linear-gradient(180deg, rgba(14, 90, 110, 0.55), rgba(20, 60, 80, 0.55));
  box-shadow: 0 0 12px rgba(0, 229, 255, 0.15);
}
.fb-settings__points {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(167, 139, 250, 0.12);
}
.fb-settings__point-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 34px;
  color: var(--fb-text-muted);
  font-size: 0.92rem;
}
.fb-settings__point-row > span {
  flex: 1;
}
.fb-settings__sub {
  display: flex;
  justify-content: flex-end;
  padding: 0 0 12px;
  border-bottom: 1px solid rgba(167, 139, 250, 0.12);
}
.fb-settings__more {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 48px;
  border: 0;
  background: transparent;
  color: var(--fb-text-muted);
  font-weight: 600;
}
.fb-settings__modes {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fb-settings__mode {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 14px;
  border-radius: var(--fb-radius-md);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.55);
  color: var(--fb-text);
  text-align: left;
}
.fb-settings__mode.is-on {
  border-color: rgba(167, 139, 250, 0.85);
  background: rgba(123, 92, 255, 0.2);
  box-shadow: 0 0 18px rgba(123, 92, 255, 0.3);
}
.fb-settings__mode.is-off {
  opacity: 0.6;
  cursor: not-allowed;
}
.fb-settings__mode-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  flex: none;
  color: #fff;
}
.fb-settings__mode-icon.is-manual {
  background: linear-gradient(135deg, #22c55e, #00b8d4);
}
.fb-settings__mode-icon.is-demo {
  background: linear-gradient(135deg, #7b5cff, #ff4fdb);
}
.fb-settings__mode-icon.is-spotify {
  background: #3a3352;
}
.fb-settings__mode-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.fb-settings__mode-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-weight: 700;
}
.fb-settings__mode-desc {
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
.fb-settings__radio {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid var(--fb-border-strong);
}
.is-on .fb-settings__radio {
  border-color: var(--fb-purple);
  background: radial-gradient(circle, #fff 0 4px, var(--fb-purple) 5px);
}
</style>
