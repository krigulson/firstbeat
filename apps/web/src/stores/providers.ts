import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { CategoryId, FilterKind, MetadataReliability, PlaybackMode, ProviderInfo } from '@firstbeat/shared'
import { filterKindsUsed } from '@firstbeat/shared'
import { api } from '@/lib/api'

type ModeInfo = ProviderInfo['playbackModes'][number]

const RELIABILITY_ORDER: MetadataReliability[] = ['reliable', 'approximate', 'unsupported']

/** Music provider capabilities and availability from GET /api/providers (never faked). */
export const useProvidersStore = defineStore('providers', () => {
  const info = ref<ProviderInfo | null>(null)
  const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
  let inflight: Promise<void> | null = null

  async function load(force = false): Promise<void> {
    if (!force && (status.value === 'ready' || inflight)) return inflight ?? undefined
    status.value = 'loading'
    inflight = api
      .providers()
      .then((res) => {
        info.value = res
        status.value = 'ready'
      })
      .catch(() => {
        status.value = 'error'
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }

  function mode(m: PlaybackMode): ModeInfo | null {
    return info.value?.playbackModes.find((x) => x.mode === m) ?? null
  }

  const builtinCatalog = computed(() => info.value?.catalogs.find((c) => c.source === 'builtin') ?? null)

  /** Worst filter reliability for a category combination on the built-in catalog. */
  function reliabilityFor(ids: readonly CategoryId[]): MetadataReliability | null {
    const filters = builtinCatalog.value?.filters
    if (!filters) return null
    const kinds: FilterKind[] = filterKindsUsed(ids)
    let worst: MetadataReliability = 'reliable'
    for (const k of kinds) {
      const r = filters[k]
      if (RELIABILITY_ORDER.indexOf(r) > RELIABILITY_ORDER.indexOf(worst)) worst = r
    }
    return worst
  }

  return { info, status, load, mode, builtinCatalog, reliabilityFor }
})
