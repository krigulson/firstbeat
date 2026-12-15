import type { CategoryId } from '@firstbeat/shared'

/** Quick sub-categories shown under a chosen category (combinations of existing categories). */
export interface CategoryPreset {
  key: string
  ids: CategoryId[]
}

export const CATEGORY_PRESETS: Partial<Record<CategoryId, CategoryPreset[]>> = {
  estonian: [
    { key: 'estonian80s', ids: ['estonian', '1980s'] },
    { key: 'estonian90s', ids: ['estonian', '1990s'] },
    { key: 'estonian2000s', ids: ['estonian', '2000s'] },
    { key: 'estonianPop', ids: ['estonian', 'pop'] },
    { key: 'estonianRock', ids: ['estonian', 'rock'] },
    { key: 'estonianHiphop', ids: ['estonian', 'hiphop'] },
    { key: 'estonianChristmas', ids: ['estonian', 'christmas'] },
    { key: 'estonianEurovision', ids: ['estonian', 'eurovision'] },
  ],
}

export function sameCategories(a: readonly CategoryId[], b: readonly CategoryId[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id))
}
