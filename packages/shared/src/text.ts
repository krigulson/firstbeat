/**
 * Sanitization for user-supplied display text (names, room names, answers).
 * Vue renders text with interpolation only, so this is defence in depth against
 * invisible/bidi spoofing characters, not an XSS filter.
 */
import { z } from 'zod'

const ranges: Array<[number, number]> = [
  [0x0000, 0x001f], // C0 controls
  [0x007f, 0x009f], // DEL + C1 controls
  [0x200b, 0x200f], // zero-width chars, LRM/RLM
  [0x2028, 0x202e], // line/paragraph separators, bidi embeddings/overrides
  [0x2066, 0x2069], // bidi isolates
]

const UNSAFE_TEXT_CHARS = new RegExp(
  ranges.map(([a, b]) => `[\\u{${a.toString(16)}}-\\u{${b.toString(16)}}]`).join('|'),
  'gu',
)

/** Strip control/zero-width/bidi characters and collapse whitespace. */
export function sanitizeDisplayText(value: string): string {
  return value.replace(UNSAFE_TEXT_CHARS, '').replace(/\s+/g, ' ').trim()
}

/** zod schema: sanitized text with a length range (applied after sanitizing). */
export const displayText = (min: number, max: number) =>
  z.string().transform(sanitizeDisplayText).pipe(z.string().min(min).max(max))

const ZWJ = String.fromCodePoint(0x200d)
const VS16 = String.fromCodePoint(0xfe0f)
const EMOJI_ONLY = new RegExp(
  `^(?:\\p{Extended_Pictographic}|\\p{Regional_Indicator}|\\p{Emoji_Modifier}|[${ZWJ}${VS16}])+$`,
  'u',
)

/** True for a short string made only of emoji code points (incl. ZWJ sequences and flags). */
export function isEmojiAvatar(value: string): boolean {
  return value.length <= 16 && EMOJI_ONLY.test(value)
}
