/**
 * Privacy probes: what a guesser / TV device has RECEIVED (Socket.IO payloads over WebSocket and
 * HTTP long-polling) and what its DOM contains (text + every attribute value).
 */
import type { Page } from '@playwright/test'

export class WireCapture {
  private readonly payloads: string[] = []

  constructor(page: Page) {
    page.on('websocket', (ws) => {
      if (!ws.url().includes('/socket.io/')) return
      ws.on('framereceived', (frame) => {
        this.payloads.push(
          typeof frame.payload === 'string' ? frame.payload : frame.payload.toString('utf8'),
        )
      })
    })
    // Socket.IO starts on HTTP long-polling before upgrading; early snapshots may arrive that way.
    page.on('response', (response) => {
      if (!response.url().includes('/socket.io/') || response.request().method() !== 'GET') return
      response
        .text()
        .then((body) => this.payloads.push(body))
        .catch(() => undefined)
    })
  }

  /** Everything received so far (copy). */
  snapshot(): string[] {
    return [...this.payloads]
  }

  get count(): number {
    return this.payloads.length
  }
}

/** The form a string takes inside a JSON payload (quotes, backslashes, control chars escaped). */
export function jsonForm(text: string): string {
  return JSON.stringify(text).slice(1, -1)
}

/**
 * D-024: the answering player's own multiple-choice options (`answer.options` in their private
 * state) are the one approved place the right answer appears before the reveal. Blank them out so
 * everything else in those frames is still checked.
 */
export function withoutOwnAnswerOptions(payloads: readonly string[]): string[] {
  return payloads.map((p) =>
    p.includes('state:private') ? p.replace(/\\?"options\\?":\{[^{}]*\}/g, '"options":{}') : p,
  )
}

/** Payloads (from a snapshot) that contain any of the secrets. */
export function leakingPayloads(payloads: readonly string[], secrets: readonly string[]): string[] {
  const forms = secrets.filter((s) => s.length > 0).map(jsonForm)
  return payloads.filter((p) => forms.some((f) => p.includes(f)))
}

/**
 * All text in the document, including hidden nodes, the title and every attribute value
 * (aria-labels, alt texts, titles, data-*). Data URLs are skipped (QR code images).
 */
export async function documentText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts: string[] = [document.title, document.body.textContent ?? '']
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const attr of Array.from(el.attributes)) {
        if (!attr.value.startsWith('data:')) parts.push(attr.value)
      }
    }
    return parts.join('\n')
  })
}
