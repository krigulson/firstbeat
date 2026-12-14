<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  CATEGORIES,
  MAX_COMBINED_CATEGORIES,
  getCategory,
  validateCategoryCombination,
  type CategoryId,
  type MetadataReliability,
} from '@firstbeat/shared'
import AppIcon from '@/design-system/components/AppIcon.vue'
import AppPill from '@/design-system/components/AppPill.vue'
import { categoryGradient, categoryIcon } from '@/lib/game'
import { useProvidersStore } from '@/stores/providers'

const model = defineModel<CategoryId[]>({ required: true })
withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false })

const { t } = useI18n()
const providers = useProvidersStore()
const error = ref<string | null>(null)

function toggle(id: CategoryId): void {
  const current = model.value
  const def = getCategory(id)
  let next: CategoryId[]
  if (current.includes(id)) {
    next = current.filter((c) => c !== id)
    if (next.length === 0) next = ['free']
  } else if (def.exclusive) {
    next = [id]
  } else {
    next = [...current.filter((c) => !getCategory(c).exclusive), id]
  }
  const check = validateCategoryCombination(next)
  if (!check.ok) {
    error.value = t(`categoryErrors.${check.error}`, { n: MAX_COMBINED_CATEGORIES })
    return
  }
  error.value = null
  model.value = next
}

function reliability(id: CategoryId): MetadataReliability | null {
  return providers.reliabilityFor([id])
}

const comboReliability = computed(() => providers.reliabilityFor(model.value))
</script>

<template>
  <div class="fb-cats">
    <div class="fb-cats__grid" role="group" :aria-label="t('create.categories')">
      <button
        v-for="c in CATEGORIES"
        :key="c.id"
        type="button"
        class="fb-cats__card"
        :class="{ 'is-on': model.includes(c.id), 'is-unsupported': reliability(c.id) === 'unsupported' }"
        :aria-pressed="model.includes(c.id)"
        :disabled="disabled || reliability(c.id) === 'unsupported'"
        @click="toggle(c.id)"
      >
        <span class="fb-cats__icon" :style="{ background: categoryGradient(c.id) }">
          <AppIcon :name="categoryIcon(c.id)" :size="20" />
        </span>
        <span class="fb-cats__name">{{ t(`categories.${c.id}`) }}</span>
        <span v-if="reliability(c.id) === 'approximate'" class="fb-cats__approx" :title="t('reliability.approximateHint')">
          ≈ <span class="fb-sr-only">{{ t('reliability.approximate') }}</span>
        </span>
        <AppIcon v-if="model.includes(c.id)" class="fb-cats__check" name="check" :size="16" />
      </button>
    </div>
    <p v-if="error" class="fb-cats__error" role="alert">{{ error }}</p>
    <p v-else-if="comboReliability === 'approximate'" class="fb-cats__note">
      <AppPill tone="gold" size="sm">{{ t('reliability.approximate') }}</AppPill>
      {{ t('reliability.approximateHint') }}
    </p>
  </div>
</template>

<style scoped>
.fb-cats__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: 8px;
}
.fb-cats__card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  min-height: 84px;
  padding: 10px;
  border-radius: var(--fb-radius-sm);
  border: 1px solid var(--fb-border);
  background: rgba(36, 28, 61, 0.55);
  color: var(--fb-text);
  text-align: left;
  transition:
    border-color var(--fb-dur) ease,
    background-color var(--fb-dur) ease,
    box-shadow var(--fb-dur) ease;
}
.fb-cats__card.is-on {
  border-color: rgba(167, 139, 250, 0.85);
  background: rgba(123, 92, 255, 0.22);
  box-shadow: 0 0 16px rgba(123, 92, 255, 0.35);
}
.fb-cats__card:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.fb-cats__icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  color: #fff;
}
.fb-cats__name {
  max-width: 100%;
  font-size: 0.86rem;
  font-weight: 600;
  line-height: 1.2;
  overflow-wrap: break-word;
  hyphens: auto;
}
.fb-cats__approx {
  position: absolute;
  top: 8px;
  right: 30px;
  color: var(--fb-gold);
  font-weight: 700;
}
.fb-cats__check {
  position: absolute;
  top: 8px;
  right: 8px;
  color: #fff;
  padding: 2px;
  border-radius: 50%;
  background: var(--fb-purple);
  box-sizing: content-box;
}
.fb-cats__error {
  margin-top: 10px;
  color: #ff9cae;
  font-size: var(--fb-text-sm);
}
.fb-cats__note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  font-size: var(--fb-text-sm);
  color: var(--fb-text-muted);
}
</style>
