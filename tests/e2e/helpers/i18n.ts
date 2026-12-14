/**
 * UI strings straight from the web app's locale files, so selectors follow copy changes and the
 * tests can run the same flow in Estonian (default) or English.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Locale = 'et' | 'en'

type Messages = { [key: string]: string | Messages }

const localesDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../apps/web/src/i18n/locales',
)

const messages: Record<Locale, Messages> = {
  et: JSON.parse(readFileSync(resolve(localesDir, 'et.json'), 'utf8')) as Messages,
  en: JSON.parse(readFileSync(resolve(localesDir, 'en.json'), 'utf8')) as Messages,
}

function lookup(locale: Locale, key: string): string {
  let node: string | Messages | undefined = messages[locale]
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') break
    node = node[part]
  }
  if (typeof node !== 'string') throw new Error(`Missing ${locale} translation: ${key}`)
  return node
}

/** vue-i18n's default plural choice: "zero | one | many" or "one | many". */
function pluralChoice(message: string, n: number): string {
  const forms = message.split('|').map((s) => s.trim())
  if (forms.length === 1) return forms[0] ?? message
  if (forms.length === 2) return (n === 1 ? forms[0] : forms[1]) ?? message
  return (n === 0 ? forms[0] : n === 1 ? forms[1] : forms[2]) ?? message
}

export type Params = Record<string, string | number>

/** Translates `key` like the app does (named interpolation; plural choice when `count` is given). */
export function tr(locale: Locale, key: string, params: Params = {}, count?: number): string {
  let message = lookup(locale, key)
  if (count !== undefined) message = pluralChoice(message, count)
  return message.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value =
      name === 'n' && count !== undefined && params.n === undefined ? count : params[name]
    return value === undefined ? `{${name}}` : String(value)
  })
}

/** Translator bound to one locale. */
export function translator(
  locale: Locale,
): (key: string, params?: Params, count?: number) => string {
  return (key, params, count) => tr(locale, key, params, count)
}

/** Escapes a string for use inside a RegExp. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Exact-text matcher (whole accessible name / text). */
export function exact(text: string): RegExp {
  return new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`)
}
