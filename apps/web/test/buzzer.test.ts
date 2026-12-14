import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import BuzzerButton from '../src/design-system/components/BuzzerButton.vue'
import type { BuzzerState } from '../src/design-system/types'

function render(state: BuzzerState) {
  return mount(BuzzerButton, { props: { state, label: 'Vajuta, et vastata!', size: 200 } })
}

describe('BuzzerButton', () => {
  it('emits press on pointerdown when ready (and vibrates)', async () => {
    const vibrate = vi.fn()
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
    const w = render('ready')
    await w.find('button').trigger('pointerdown', { button: 0 })
    expect(w.emitted('press')).toHaveLength(1)
    expect(vibrate).toHaveBeenCalled()
    expect(w.find('button').attributes('aria-disabled')).toBe('false')
  })

  it('does not double-fire when the pointerdown is followed by its click', async () => {
    const w = render('ready')
    const btn = w.find('button')
    await btn.trigger('pointerdown', { button: 0 })
    await btn.trigger('click', { detail: 1 })
    expect(w.emitted('press')).toHaveLength(1)
  })

  it('supports keyboard activation (click with detail 0)', async () => {
    const w = render('ready')
    await w.find('button').trigger('click', { detail: 0 })
    expect(w.emitted('press')).toHaveLength(1)
  })

  it.each<BuzzerState>(['locked', 'disabled', 'pending', 'won'])('ignores presses when %s', async (state) => {
    const w = render(state)
    const btn = w.find('button')
    await btn.trigger('pointerdown', { button: 0 })
    await btn.trigger('click', { detail: 0 })
    expect(w.emitted('press')).toBeUndefined()
    expect(btn.attributes('aria-disabled')).toBe('true')
    expect(btn.attributes('tabindex')).toBe('-1')
  })

  it('reflects the state in its class and shows the label', () => {
    const w = render('locked')
    expect(w.classes()).toContain('is-locked')
    expect(w.text()).toContain('Vajuta, et vastata!')
    expect(w.find('button').attributes('aria-label')).toBe('Vajuta, et vastata!')
  })

  it('ignores secondary mouse buttons', async () => {
    const w = render('ready')
    await w.find('button').trigger('pointerdown', { button: 2 })
    expect(w.emitted('press')).toBeUndefined()
  })
})
