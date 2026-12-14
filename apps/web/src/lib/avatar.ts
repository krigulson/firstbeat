import type { AvatarSpec } from '@firstbeat/shared'

/** Curated, music/party-flavoured emoji set for generated avatars (no photos — D-009). */
export const AVATAR_EMOJIS = [
  '🎧', '🎤', '🎸', '🥁', '🎹', '🎷', '🎺', '🎻', '🪩', '🦄', '🐯', '🦊',
  '🐼', '🐸', '🐙', '🦉', '🐧', '🦁', '🐨', '🐵', '👽', '🤖', '👻', '🌵',
  '🍕', '🌮', '🍩', '🍉', '🔥', '⚡', '🌈', '🚀', '⭐', '🌙', '🍀', '💎',
] as const

/** Hue stops offered in the color picker (degrees). */
export const AVATAR_HUES = [262, 290, 315, 340, 10, 32, 48, 140, 165, 190, 210, 235] as const

export function randomAvatar(rand: () => number = Math.random): AvatarSpec {
  const emoji = AVATAR_EMOJIS[Math.floor(rand() * AVATAR_EMOJIS.length)] ?? '🎧'
  const hue = AVATAR_HUES[Math.floor(rand() * AVATAR_HUES.length)] ?? 262
  return { emoji, hue }
}

/** Two-stop gradient for an avatar hue (vivid, works on the dark background). */
export function avatarGradient(hue: number): string {
  const h = ((Math.round(hue) % 360) + 360) % 360
  const h2 = (h + 38) % 360
  return `linear-gradient(140deg, hsl(${h} 85% 66%), hsl(${h2} 78% 46%))`
}

export function isAvatarSpec(value: unknown): value is AvatarSpec {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v.emoji === 'string' &&
    v.emoji.length > 0 &&
    v.emoji.length <= 16 &&
    typeof v.hue === 'number' &&
    Number.isInteger(v.hue) &&
    v.hue >= 0 &&
    v.hue <= 359
  )
}
