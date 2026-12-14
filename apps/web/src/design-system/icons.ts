/**
 * Inline SVG icon set (24×24, 2px round strokes). Rendered by AppIcon.vue without v-html.
 * Several glyphs follow the open-source Feather/Lucide visual language (MIT/ISC).
 */
export type IconElement =
  | { tag: 'path'; d: string }
  | { tag: 'circle'; cx: number; cy: number; r: number }
  | { tag: 'rect'; x: number; y: number; width: number; height: number; rx?: number }

export interface IconDefinition {
  /** Filled glyph (fill: currentColor, no stroke). */
  filled?: boolean
  nodes: IconElement[]
}

const p = (d: string): IconElement => ({ tag: 'path', d })
const c = (cx: number, cy: number, r: number): IconElement => ({ tag: 'circle', cx, cy, r })
const r = (x: number, y: number, width: number, height: number, rx = 0): IconElement => ({
  tag: 'rect',
  x,
  y,
  width,
  height,
  rx,
})

export const ICONS = {
  plus: { nodes: [p('M12 5v14M5 12h14')] },
  minus: { nodes: [p('M5 12h14')] },
  'arrow-right': { nodes: [p('M5 12h14M13 6l6 6-6 6')] },
  'arrow-left': { nodes: [p('M19 12H5M11 6l-6 6 6 6')] },
  'chevron-down': { nodes: [p('M6 9l6 6 6-6')] },
  'chevron-up': { nodes: [p('M6 15l6-6 6 6')] },
  'chevron-right': { nodes: [p('M9 6l6 6-6 6')] },
  x: { nodes: [p('M18 6 6 18M6 6l12 12')] },
  check: { nodes: [p('M20 6 9 17l-5-5')] },
  qr: {
    nodes: [r(3, 3, 7, 7, 1.5), r(14, 3, 7, 7, 1.5), r(3, 14, 7, 7, 1.5), r(14, 14, 3, 3, 0.5), r(18, 18, 3, 3, 0.5), p('M21 14v1M14 21h1')],
  },
  share: { nodes: [p('M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7')] },
  users: {
    nodes: [p('M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'), c(9, 7, 4), p('M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75')],
  },
  user: { nodes: [c(12, 8, 4), p('M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1')] },
  'user-plus': { nodes: [p('M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2'), c(8.5, 7, 4), p('M20 8v6M23 11h-6')] },
  crown: { filled: true, nodes: [p('M2.5 7.5 7.4 11.4 12 4.5l4.6 6.9 4.9-3.9-1.9 11H4.4z')] },
  settings: {
    nodes: [
      c(12, 12, 3),
      p(
        'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
      ),
    ],
  },
  music: { nodes: [p('M9 18V5l12-2v13'), c(6, 18, 3), c(18, 16, 3)] },
  calendar: { nodes: [r(3, 4, 18, 18, 2), p('M16 2v4M8 2v4M3 10h18')] },
  bolt: { filled: true, nodes: [p('M13.5 2 4 13.5h7L10 22l10-12h-7.2z')] },
  'bolt-outline': { nodes: [p('M13 2 3 14h9l-1 8 10-12h-9l1-8z')] },
  trophy: {
    nodes: [p('M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3')],
  },
  search: { nodes: [c(11, 11, 7), p('m21 21-4.35-4.35')] },
  play: { filled: true, nodes: [p('M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z')] },
  pause: { filled: true, nodes: [r(5.5, 4, 4.5, 16, 1.2), r(14, 4, 4.5, 16, 1.2)] },
  stop: { filled: true, nodes: [r(5, 5, 14, 14, 2.5)] },
  refresh: { nodes: [p('M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6')] },
  shuffle: { nodes: [p('M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5')] },
  pencil: { nodes: [p('M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z')] },
  copy: { nodes: [r(9, 9, 13, 13, 2), p('M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1')] },
  link: {
    nodes: [
      p('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71'),
      p('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'),
    ],
  },
  tv: { nodes: [r(2, 7, 20, 14, 2), p('m17 2-5 5-5-5')] },
  volume: { nodes: [p('M11 5 6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14')] },
  'volume-x': { nodes: [p('M11 5 6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6')] },
  wifi: { nodes: [p('M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01')] },
  'wifi-off': {
    nodes: [
      p(
        'M1 1l22 22M16.72 11.06A10.94 10.94 0 0 1 19 12.55M5 12.55a10.94 10.94 0 0 1 5.17-2.39M10.71 5.05A16 16 0 0 1 22.58 9M1.42 9a15.91 15.91 0 0 1 4.7-2.88M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01',
      ),
    ],
  },
  star: {
    filled: true,
    nodes: [p('M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.08 1.12-6.54L2.5 9.41l6.56-.95z')],
  },
  flag: { nodes: [p('M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7')] },
  vinyl: { nodes: [c(12, 12, 10), c(12, 12, 5.5), c(12, 12, 1.5)] },
  cassette: { nodes: [r(2, 5, 20, 14, 2), c(8, 11, 2), c(16, 11, 2), p('M10 11h4M6.5 19l1.5-3.5h8l1.5 3.5')] },
  disc: { nodes: [c(12, 12, 10), c(12, 12, 3), p('M6.5 12A5.5 5.5 0 0 1 12 6.5')] },
  mp3: { nodes: [r(6, 2, 12, 20, 2.5), c(12, 14.5, 3), p('M10 6.5h4')] },
  phone: { nodes: [r(5, 2, 14, 20, 2.5), p('M11 18h2')] },
  sparkles: {
    nodes: [p('M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z')],
  },
  mic: { nodes: [r(9, 2, 6, 12, 3), p('M19 10v1a7 7 0 0 1-14 0v-1M12 18v4M8 22h8')] },
  guitar: {
    nodes: [
      p('M20 4l-6.5 6.5M18 2l4 4'),
      p('M11.5 9.5c-1.5-.5-3.2 0-4.2 1L5 12.8c-2 2-2 5.2 0 7.2s5.2 2 7.2 0l2.3-2.3c1-1 1.5-2.7 1-4.2'),
      c(9.5, 14.5, 1.5),
    ],
  },
  hat: { nodes: [p('M2 17c3 2.2 17 2.2 20 0M5 16.6c0-5 1.5-9 4-9 1 0 2 1 3 1s2-1 3-1c2.5 0 4 4 4 9')] },
  headphones: {
    nodes: [
      p('M3 18v-6a9 9 0 0 1 18 0v6'),
      p('M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z'),
    ],
  },
  heart: {
    nodes: [
      p('M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z'),
    ],
  },
  snowflake: { nodes: [p('M12 2v20M4.93 7l14.14 10M4.93 17 19.07 7M9 4l3 2 3-2M9 20l3-2 3 2')] },
  film: { nodes: [r(2, 2, 20, 20, 2.5), p('M7 2v20M17 2v20M2 12h20M2 7h5M2 17h5M17 17h5M17 7h5')] },
  list: { nodes: [p('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01')] },
  gamepad: { nodes: [r(2, 6, 20, 12, 6), p('M6 12h4M8 10v4M15 13h.01M18 11h.01')] },
  clock: { nodes: [c(12, 12, 10), p('M12 6v6l4 2')] },
  timer: { nodes: [c(12, 14, 8), p('M12 10v4l2 2M9 2h6')] },
  info: { nodes: [c(12, 12, 10), p('M12 16v-4M12 8h.01')] },
  alert: {
    nodes: [p('M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01')],
  },
  logout: { nodes: [p('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9')] },
  more: { filled: true, nodes: [c(12, 5, 1.8), c(12, 12, 1.8), c(12, 19, 1.8)] },
  menu: { nodes: [p('M3 6h18M3 12h18M3 18h18')] },
  lock: { nodes: [r(4, 11, 16, 11, 2), p('M8 11V7a4 4 0 0 1 8 0v4')] },
  skip: { nodes: [p('M5 4l10 8-10 8zM19 5v14')] },
  bars: { nodes: [p('M6 20V10M12 20V4M18 20v-6')] },
  swap: { nodes: [p('M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3')] },
  speaker: { nodes: [r(4, 2, 16, 20, 2.5), c(12, 14, 4), p('M12 6h.01')] },
  camera: {
    nodes: [p('M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z'), c(12, 13, 4)],
  },
  globe: {
    nodes: [c(12, 12, 10), p('M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z')],
  },
  target: { nodes: [c(12, 12, 10), c(12, 12, 6), c(12, 12, 2)] },
  hand: {
    nodes: [
      p('M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8'),
      p('M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15'),
    ],
  },
  flame: {
    nodes: [
      p('M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z'),
    ],
  },
  'check-circle': { nodes: [c(12, 12, 10), p('m8 12 3 3 5-6')] },
  'x-circle': { nodes: [c(12, 12, 10), p('m15 9-6 6M9 9l6 6')] },
  waveform: { nodes: [p('M2 12h3.2l2.1-4.6 3.1 10.4 3.2-13.6 3 11.2 1.9-3.4H22')] },
  equalizer: { nodes: [p('M3 11v2M6.5 9v6M10 6v12M13.5 3v18M17 7.5v9M20.5 10.5v3')] },
  eye: { nodes: [p('M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z'), c(12, 12, 3)] },
  'caret-up': { filled: true, nodes: [p('M12 6.5 19 16H5z')] },
  'caret-down': { filled: true, nodes: [p('M12 17.5 5 8h14z')] },
  dice: { nodes: [r(3, 3, 18, 18, 4), p('M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01')] },
  radio: {
    nodes: [c(12, 12, 2), p('M16.24 7.76a6 6 0 0 1 0 8.49M7.76 16.24a6 6 0 0 1 0-8.49M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14')],
  },
  sliders: { nodes: [p('M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6')] },
  hourglass: { nodes: [p('M6 2h12M6 22h12M7 2v4.5a5 5 0 0 0 2 4L12 12l3-1.5a5 5 0 0 0 2-4V2M7 22v-4.5a5 5 0 0 1 2-4L12 12l3 1.5a5 5 0 0 1 2 4V22')] },
  grid: { nodes: [r(3, 3, 7, 7, 1.5), r(14, 3, 7, 7, 1.5), r(3, 14, 7, 7, 1.5), r(14, 14, 7, 7, 1.5)] },
  gift: { nodes: [r(3, 8, 18, 4, 1), p('M12 8v13M19 12v9H5v-9M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5')] },
} satisfies Record<string, IconDefinition>

export type IconName = keyof typeof ICONS
