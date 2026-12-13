import type { CatalogProvider, ProviderAvailability } from '@firstbeat/music-provider'
import type { ProviderInfo } from '@firstbeat/shared'
import type { SpotifyGate } from './provider-registry'

/** i18n key for an unavailable provider, from a stable reason code. */
export function unavailableReasonKey(availability: ProviderAvailability): string | null {
  return availability.available ? null : `providers.unavailable.${availability.reason}`
}

/** Builds the `GET /api/providers` payload. */
export async function buildProviderInfo(params: {
  builtinCatalog: CatalogProvider
  spotify: SpotifyGate
  builtinTrackCount: number | null
}): Promise<ProviderInfo> {
  const { builtinCatalog, spotify } = params
  const spotifyReason = spotify.gameplayEnabled ? null : (unavailableReasonKey(spotify.availability) ?? 'providers.unavailable.policy_restricted')
  const builtinAvailability = await builtinCatalog.availability()
  return {
    playbackModes: [
      { mode: 'demo', available: true, isRealAudio: false, unavailableReason: null },
      { mode: 'manual', available: true, isRealAudio: true, unavailableReason: null },
      { mode: 'spotify', available: spotify.gameplayEnabled, isRealAudio: true, unavailableReason: spotifyReason },
    ],
    catalogs: [
      {
        source: 'builtin',
        available: builtinAvailability.available,
        unavailableReason: unavailableReasonKey(builtinAvailability),
        filters: builtinCatalog.capabilities().filters,
        trackCount: params.builtinTrackCount,
      },
      {
        source: 'spotify',
        available: spotify.gameplayEnabled,
        unavailableReason: spotifyReason,
        filters: { ...spotify.catalogFilters },
        trackCount: null,
      },
    ],
    spotify: {
      gameplayEnabled: spotify.gameplayEnabled,
      configured: spotify.configured,
      policyNote: spotify.policyNote,
    },
  }
}
