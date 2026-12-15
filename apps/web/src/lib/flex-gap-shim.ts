/**
 * Chromium < 84 (e.g. LG webOS 6 smart TVs, Chromium 79) ignores `gap` on flex containers, so icons
 * touch their labels and list rows stick together. Where that is the case, emulate the gap with
 * margins on the children. Modern browsers never run this (feature test first).
 */
const MARK = 'data-fb-gap'

export function supportsFlexGap(): boolean {
  const box = document.createElement('div')
  box.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden'
  box.appendChild(document.createElement('div'))
  box.appendChild(document.createElement('div'))
  document.body.appendChild(box)
  const ok = box.scrollHeight === 1
  box.remove()
  return ok
}

function inFlow(el: Element): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false
  const cs = getComputedStyle(el)
  return cs.display !== 'none' && cs.position !== 'absolute' && cs.position !== 'fixed'
}

type Side = 'marginTop' | 'marginBottom' | 'marginLeft' | 'marginRight'

/** Sets one margin of `el`, unless the stylesheet already gives that side a margin. */
function setGap(el: HTMLElement, side: Side, px: number): void {
  const mine = (el.getAttribute(MARK) ?? '').split(' ').filter(Boolean)
  if (!mine.includes(side)) {
    if (getComputedStyle(el)[side] !== '0px') return
    mine.push(side)
    el.setAttribute(MARK, mine.join(' '))
  }
  el.style[side] = `${px}px`
}

/** Applies the gap of one flex container to its children. */
export function applyFlexGap(container: Element): void {
  if (!(container instanceof HTMLElement)) return
  const cs = getComputedStyle(container)
  if (cs.display !== 'flex' && cs.display !== 'inline-flex') return
  const rowGap = parseFloat(cs.rowGap) || 0
  const colGap = parseFloat(cs.columnGap) || 0
  if (!rowGap && !colGap) return
  const dir = cs.flexDirection
  const column = dir.startsWith('column')
  const reverse = dir.endsWith('reverse')
  const side: Side = column ? (reverse ? 'marginBottom' : 'marginTop') : reverse ? 'marginRight' : 'marginLeft'
  const main = column ? rowGap : colGap
  const wrapsRows = !column && cs.flexWrap !== 'nowrap' && rowGap > 0
  Array.from(container.children)
    .filter(inFlow)
    .forEach((kid, i) => {
      if (i > 0 && main) setGap(kid, side, main)
      // Wrapping rows: also space between lines (approximation: below every item).
      if (wrapsRows) setGap(kid, 'marginBottom', rowGap)
    })
}

function applyTree(root: Element): void {
  applyFlexGap(root)
  root.querySelectorAll('*').forEach(applyFlexGap)
}

export function installFlexGapShim(): void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined' || supportsFlexGap()) return
  document.documentElement.classList.add('no-flex-gap')
  const pending = new Set<Element>()
  let scheduled = false
  const flush = () => {
    scheduled = false
    for (const el of pending) if (el.isConnected) applyTree(el)
    pending.clear()
  }
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.target instanceof Element) pending.add(r.target)
      r.addedNodes.forEach((n) => {
        if (n instanceof Element) pending.add(n)
      })
    }
    if (!scheduled) {
      scheduled = true
      requestAnimationFrame(flush)
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
  applyTree(document.body)
}
