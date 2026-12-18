import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { PublicPlayer } from '@firstbeat/shared'
import LeaderboardList from '../src/design-system/components/LeaderboardList.vue'
import { i18n, setLocale } from '../src/i18n'

const player = (id: string, name: string, score: number, seat: number): PublicPlayer => ({
  id,
  name,
  avatar: { emoji: '🎧', hue: 200 },
  isHost: false,
  isDj: false,
  connected: true,
  score,
  seat,
  latencyMs: null,
  streak: 0,
})

function render(props: InstanceType<typeof LeaderboardList>['$props']) {
  setLocale('et')
  return mount(LeaderboardList, { props, global: { plugins: [i18n] } })
}

describe('LeaderboardList', () => {
  const players = [player('a', 'Karl', 45, 0), player('b', 'Liis', 55, 1), player('c', 'Martin', 35, 2)]

  it('orders by score and shows ranks', () => {
    const w = render({ players })
    const rows = w.findAll('li')
    expect(rows.map((r) => r.find('.fb-lb__name').text())).toEqual(['Liis', 'Karl', 'Martin'])
    expect(rows[1]!.find('.fb-lb__rank').text()).toBe('2')
  })

  it('shows the crown for the leader only when someone has points', () => {
    expect(render({ players }).findAll('.fb-lb__crown')).toHaveLength(1)
    const zero = players.map((p) => ({ ...p, score: 0 }))
    expect(render({ players: zero }).findAll('.fb-lb__crown')).toHaveLength(0)
  })

  it('shows ▲▼ rank changes from previousRanks with accessible labels', () => {
    const w = render({ players, previousRanks: { a: 1, b: 2, c: 3 }, showChanges: true })
    const up = w.find('.fb-lb__change.is-up')
    const down = w.find('.fb-lb__change.is-down')
    expect(up.attributes('aria-label')).toBe('Tõusis 1 koha võrra')
    expect(down.attributes('aria-label')).toBe('Langes 1 koha võrra')
    expect(w.findAll('.fb-lb__change')).toHaveLength(2)
  })

  it('hides rank changes unless asked', () => {
    const w = render({ players, previousRanks: { a: 1, b: 2, c: 3 } })
    expect(w.findAll('.fb-lb__change')).toHaveLength(0)
  })

  it('shows round points and the final score', () => {
    const w = render({ players, roundPoints: { b: 15 } })
    expect(w.find('.fb-lb__delta').text()).toBe('+15')
    expect(w.findAll('.fb-lb__score')[0]!.text()).toBe('55p')
  })

  it('marks the local player for screen readers', () => {
    const w = render({ players, meId: 'c' })
    expect(w.find('li.is-me').text()).toContain('Martin')
    expect(w.find('li.is-me .fb-sr-only').text()).toBe('(Sina)')
  })

  it('respects the limit', () => {
    expect(render({ players, limit: 2 }).findAll('li')).toHaveLength(2)
  })
})
