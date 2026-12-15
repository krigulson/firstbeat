import { describe, expect, it } from 'vitest'
import { CATEGORY_IDS, ERROR_CODES, GAME_PHASES, PLAYBACK_MODES, DJ_ROTATION_RULES } from '@firstbeat/shared'
import en from '../src/i18n/locales/en.json'
import et from '../src/i18n/locales/et.json'
import { errorMessage, providerReasonMessage } from '../src/i18n/errors'
import { i18n, setLocale } from '../src/i18n'

type Tree = { [key: string]: string | Tree }

function keys(tree: Tree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`),
  )
}

function lookup(tree: Tree, path: string): string | undefined {
  let node: string | Tree | undefined = tree
  for (const part of path.split('.')) {
    if (node == null || typeof node === 'string') return undefined
    node = node[part]
  }
  return typeof node === 'string' ? node : undefined
}

describe('i18n catalogs', () => {
  const etKeys = keys(et as Tree)
  const enKeys = keys(en as Tree)

  it('every English key exists in Estonian', () => {
    expect(enKeys.filter((k) => !etKeys.includes(k))).toEqual([])
  })

  it('every Estonian key exists in English', () => {
    expect(etKeys.filter((k) => !enKeys.includes(k))).toEqual([])
  })

  it('has no empty translations', () => {
    for (const k of etKeys) expect(lookup(et as Tree, k), k).not.toBe('')
    for (const k of enKeys) expect(lookup(en as Tree, k), k).not.toBe('')
  })

  it('placeholders match between languages', () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
    for (const k of etKeys) {
      expect(vars(lookup(et as Tree, k)!), k).toEqual(vars(lookup(en as Tree, k)!))
    }
  })

  it('covers every contract enum the UI renders', () => {
    for (const code of ERROR_CODES) expect(lookup(et as Tree, `errors.${code}`), code).toBeTruthy()
    for (const c of CATEGORY_IDS) expect(lookup(et as Tree, `categories.${c}`), c).toBeTruthy()
    for (const p of GAME_PHASES) expect(lookup(et as Tree, `phases.${p}`), p).toBeTruthy()
    for (const m of PLAYBACK_MODES) expect(lookup(et as Tree, `playbackModes.${m}`), m).toBeTruthy()
    for (const r of DJ_ROTATION_RULES) expect(lookup(et as Tree, `djRotation.${r}`), r).toBeTruthy()
  })

  it('uses the concept wording in Estonian (default locale)', () => {
    expect(i18n.global.locale.value).toBe('et')
    expect(et.landing.createRoom).toBe('Loo mänguruum')
    expect(et.landing.joinTitle).toBe('Liitu ruumiga')
    expect(et.game.buzz).toBe('Vajuta, et vastata!')
    expect(et.answer.submit).toBe('Kinnita vastus')
    expect(et.dj.youChoose).toBe('Sina valid järgmise loo!')
  })

  it('never contains the tagline (it is not translated)', () => {
    for (const k of etKeys) expect(lookup(et as Tree, k)).not.toContain('Pick. Buzz. Win.')
  })
})

describe('error + provider reason mapping', () => {
  it('maps error codes to localized text', () => {
    setLocale('et')
    expect(errorMessage('NOT_HOST')).toBe('Seda saab teha ainult mängujuht.')
    expect(errorMessage('NOT_ENOUGH_PLAYERS')).toContain('2')
    setLocale('en')
    expect(errorMessage('ROOM_NOT_FOUND')).toBe('Room not found. Check the code.')
    setLocale('et')
  })

  it('maps dotted provider reason keys from the server', () => {
    expect(providerReasonMessage('providers.unavailable.policy_restricted')).toContain('Spotify')
    expect(providerReasonMessage('not_configured')).toBe(et.providerReasons.not_configured)
    expect(providerReasonMessage('something_new')).toBe(et.providerReasons.unknown)
    expect(providerReasonMessage(null)).toBe(et.providerReasons.unknown)
  })
})

describe('Estonian wording (owner review)', () => {
  it('uses Estonian words, correct number forms and Estonian quotes', () => {
    setLocale('et')
    const t = i18n.global.t
    expect(et.common.leaderboard).toBe('Edetabel')
    expect(et.leaderboard.title).toBe('Edetabel')
    expect(et.criteria.artist).toBe('Esitaja')
    expect(t('dj.pointsEarned', { n: 1 }, 1)).toBe('+1 punkt!')
    expect(t('dj.pointsEarned', { n: 3 }, 3)).toBe('+3 punkti!')
    expect(t('results.streakRounds', { n: 1 }, 1)).toBe('1 voor')
    expect(t('results.streakRounds', { n: 4 }, 4)).toBe('4 vooru')
    const values: string[] = []
    const collect = (tree: Tree) => Object.values(tree).forEach((v) => (typeof v === 'string' ? values.push(v) : collect(v)))
    collect(et as Tree)
    const all = values.join('\n')
    for (const word of ['Liiderbord', 'liiderbord', '”', 'lobby', 'host']) expect(all, word).not.toContain(word)
  })
})
