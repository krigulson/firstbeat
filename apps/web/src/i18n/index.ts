import { createI18n } from 'vue-i18n'
import en from './locales/en.json'
import et from './locales/et.json'

export const SUPPORTED_LOCALES = ['et', 'en'] as const
export type AppLocale = (typeof SUPPORTED_LOCALES)[number]
export const DEFAULT_LOCALE: AppLocale = 'et'

export type MessageSchema = typeof et

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value)
}

export const i18n = createI18n<[MessageSchema], AppLocale, false>({
  legacy: false,
  locale: DEFAULT_LOCALE,
  fallbackLocale: 'en',
  messages: { et, en },
  missingWarn: import.meta.env.DEV,
  fallbackWarn: false,
})

/** Switch the UI language (also updates <html lang>). Persistence lives in the identity store. */
export function setLocale(locale: AppLocale): void {
  i18n.global.locale.value = locale
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}

/** Translate outside components (stores, helpers). */
export function t(key: string, params?: Record<string, unknown>): string {
  return params ? i18n.global.t(key, params) : i18n.global.t(key)
}

/** Pluralized translation outside components. */
export function tc(key: string, count: number, params?: Record<string, unknown>): string {
  return i18n.global.t(key, { n: count, ...params }, count)
}

export function te(key: string): boolean {
  return i18n.global.te(key)
}
