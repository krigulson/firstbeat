# FIRSTBEAT — Design System

Source of truth: `design/ui-ux-concept.png` (approved UI/UX concept board). This document records the
tokens extracted from it and how they map to code (`apps/web/src/design-system/`).

## 1. Observations from the concept board

- **Mood**: dark, premium, concert-like. Near-black purple background with soft radial purple/magenta
  glows; glassy dark-purple cards with 1px lavender-tinted borders; neon glow on primary actions.
- **Logo**: rounded-square app icon, purple (#7B5CFF) → magenta (#FF4FDB) diagonal gradient, white
  heartbeat-style waveform. Wordmark "FIRSTBEAT": "FIRST" white, "BEAT" purple→magenta gradient, bold
  Space Grotesk, slight letter spacing.
- **Phone screens** (in the board's order, Estonian UI):
  1. *Ruumi loomine / liitumine* – logo, "Pick. Buzz. Win.", subtitle, primary gradient button
     "Loo mänguruum +", section title "Liitu ruumiga", code input + square arrow button,
     "Skaneeri QR-kood" secondary button, "Ühenda Spotify" row with check.
  2. *Mänguruum / lobby* – back arrow, "Ruum: Q7F8K", share icon; room name with ♫; "6 mängijat" + provider
     status; player list card (avatar, name, crown for host, green online dot); primary "Alusta mängu";
     text button "⚙ Mänguseaded".
  3. *Muusika klipp mängib* – "Voor 3 / 15" + gradient progress bar; category pill "2000ndad";
     big circular visualizer (concentric rings, cyan + magenta sweeping arcs, waveform glyph center);
     "Kuula ja arva…"; clip progress bar + "0:07 / 0:15"; faint equalizer bars along the bottom.
  4. *Kiireim vajutab* – same header; giant magenta buzzer (radial gradient pink→magenta, outer glow ring,
     lightning bolt, "Vajuta, et vastata!").
  5. *Vastamine ja punktid* – avatar, "Sinu kord!", close ×; three field cards (icon + small label +
     value: Loo nimi / Artist / Aasta); green "Kinnita vastus ✓"; results list "+10p Loo nimi", "+5p Artist".
  6. *Järgmise loo valimine* – trophy + confetti, gold "+15 punkti!", "Sina valid järgmise loo!",
     category dropdown, track rows (artwork, title, artist, round action button), search "Või otsi ise lugu…".
- **TV mode**: logo top-left, "Voor 3 / 15" top-right, "Liiderbord" card on the left (crown for #1,
  rank, avatar, name, points), central visualizer ring + "Kuula ja arva…", right column: category pill and
  criteria cards (icon + label + gold points "10p").
- **Settings panel**: icon + label rows; criteria chips with checks; dropdowns; segmented clip length
  (10 s / 15 s / 20 s); toggles (purple when on) for stealing and random clip start.

## 2. Tokens

| Token | Value | Use |
|---|---|---|
| `--fb-purple` | `#7B5CFF` | primary brand, primary buttons, toggles |
| `--fb-magenta` | `#FF4FDB` | buzzer, gradient end, highlights |
| `--fb-cyan` | `#00E5FF` | visualizer accent, info |
| `--fb-green` | `#22C55E` | success, confirm answer, online dot, +points |
| `--fb-gold` | `#FFB020` | points, trophy, crown, winner |
| `--fb-red` | `#FF4D6A` | incorrect, errors (derived) |
| `--fb-bg` | `#0B0814` | app background (near-black, purple undertone) |
| `--fb-bg-elevated` | `#140F24` | page sections |
| `--fb-surface` | `#1B1530` | cards, list rows |
| `--fb-surface-2` | `#241C3D` | inputs, pills, hovered rows |
| `--fb-border` | `rgba(167, 139, 250, 0.18)` | 1px card borders |
| `--fb-text` | `#F5F3FF` | primary text |
| `--fb-text-muted` | `#A79FC7` | secondary text (lavender-gray) |
| `--fb-gradient-primary` | `linear-gradient(135deg, #7B5CFF, #A855F7 55%, #FF4FDB)` | primary CTA, logo |
| radius | 12 / 16 / 24 / 999 | inputs / cards / phone sheets / pills |
| glow | `0 0 24px rgba(123,92,255,.45)` | primary button, active states |

Typography: **Space Grotesk** (headings, scores, countdowns, wordmark) and **Inter** (body, labels),
self-hosted via `@fontsource-variable/*`. Timers and scores use `font-variant-numeric: tabular-nums`.

## 3. Motion

Countdown scale/fade, buzzer idle pulse + press ripple, decorative visualizer (explicitly decorative –
not analyzed audio), DJ hand-off transition, score count-up, correct (green flash + check) and incorrect
(red shake) feedback, track reveal flip/blur-in, confetti + podium on results, optional haptics via
`navigator.vibrate`. All motion respects `prefers-reduced-motion: reduce` (animations reduced to fades).

> Agent D extends this document with the component inventory and implementation details.
