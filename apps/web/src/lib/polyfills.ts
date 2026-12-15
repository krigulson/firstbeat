/**
 * Small polyfills for older browser engines, mainly smart-TV browsers for TV mode: LG webOS 6 (2021)
 * runs Chromium 79. Syntax is lowered by the build (`build.target` in vite.config.ts); these cover the
 * few newer built-in APIs the app and its libraries call. Each one is installed only if missing.
 */

type Indexable<T> = { length: number; [index: number]: T }

function at<T>(this: Indexable<T>, index: number): T | undefined {
  const n = Math.trunc(index) || 0
  const i = n < 0 ? this.length + n : n
  return i < 0 || i >= this.length ? undefined : this[i]
}

function define(target: object, name: string, value: unknown): void {
  if (!(name in target)) Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false })
}

define(Array.prototype, 'at', at)
define(String.prototype, 'at', at)

define(Array.prototype, 'findLast', function findLast<T>(this: T[], fn: (v: T, i: number, a: T[]) => unknown): T | undefined {
  for (let i = this.length - 1; i >= 0; i--) if (fn(this[i] as T, i, this)) return this[i]
  return undefined
})
define(Array.prototype, 'findLastIndex', function findLastIndex<T>(this: T[], fn: (v: T, i: number, a: T[]) => unknown): number {
  for (let i = this.length - 1; i >= 0; i--) if (fn(this[i] as T, i, this)) return i
  return -1
})

define(Object, 'hasOwn', (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, key))

define(String.prototype, 'replaceAll', function replaceAll(this: string, search: string | RegExp, replacement: string): string {
  if (search instanceof RegExp) return this.replace(search, replacement)
  return this.split(search).join(replacement)
})

// Plain-data deep copy (all the app clones: settings objects).
define(globalThis, 'structuredClone', <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T)

if (typeof AbortSignal !== 'undefined') {
  define(AbortSignal, 'timeout', (ms: number) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
  })
}
