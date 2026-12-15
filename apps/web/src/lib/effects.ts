/**
 * Visual effects level. Smart-TV browsers have weak GPUs: blurred, masked and endlessly animated layers
 * (the listening visualizer, the equalizer, frosted cards) are re-composited every frame there, so
 * every screen change reaches the TV late. In "lite" mode those effects are switched off (layout and
 * information stay the same). Chosen automatically; `?effects=lite|full` overrides and is remembered.
 */
export type EffectsLevel = 'full' | 'lite'

const STORAGE_KEY = 'firstbeat:effects'
const TV_BROWSER = /Web0S|webOS|SmartTV|SMART-TV|Tizen|NetCast|HbbTV|BRAVIA|AFT[A-Z]|CrKey|GoogleTV|Android TV/i

/** Old engines (TV browsers lag years behind) are treated like TVs. */
export function isLowPowerBrowser(ua: string): boolean {
  if (TV_BROWSER.test(ua)) return true
  const chrome = /Chrom(?:e|ium)\/(\d+)/.exec(ua)
  return chrome != null && Number(chrome[1]) < 90
}

function stored(): EffectsLevel | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'full' || v === 'lite' ? v : null
  } catch {
    return null
  }
}

export function currentEffects(): EffectsLevel {
  return document.documentElement.classList.contains('fb-lite') ? 'lite' : 'full'
}

export function setEffects(level: EffectsLevel, remember = true): void {
  document.documentElement.classList.toggle('fb-lite', level === 'lite')
  if (remember) {
    try {
      localStorage.setItem(STORAGE_KEY, level)
    } catch {
      // private mode: not remembered
    }
  }
}

export function applyInitialEffects(): void {
  if (typeof document === 'undefined') return
  const param = new URLSearchParams(location.search).get('effects')
  if (param === 'lite' || param === 'full') {
    setEffects(param)
    return
  }
  setEffects(stored() ?? (isLowPowerBrowser(navigator.userAgent) ? 'lite' : 'full'), false)
}
