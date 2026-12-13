/**
 * @firstbeat/provider-mock — built-in curated catalog (song facts only, no audio), demo playback
 * (synthesized placeholder audio, never the real recording), manual playback (a human plays the
 * real song) and the custom-track factory.
 */
export { BUILTIN_TRACKS } from './catalog/builtin-tracks'
export {
  BUILTIN_CATALOG_CAPABILITIES,
  MAX_RESULTS as BUILTIN_CATALOG_MAX_RESULTS,
  cloneTrack,
  createBuiltinCatalog,
} from './catalog/builtin-catalog'
export type { BuiltinCatalogOptions } from './catalog/builtin-catalog'
export { normalizeSearchText } from './catalog/search'
export {
  DEMO_BPM_RANGE,
  DEMO_PLAYBACK_CAPABILITIES,
  DEMO_ROOT_SEMITONE_RANGE,
  createDemoPlaybackAdapter,
  demoPlaybackAdapter,
  deriveDemoSpec,
} from './playback/demo-adapter'
export type { DemoPlaybackAdapterOptions } from './playback/demo-adapter'
export { MANUAL_PLAYBACK_CAPABILITIES, manualPlaybackAdapter } from './playback/manual-adapter'
export { createCustomTrack } from './custom-track'
