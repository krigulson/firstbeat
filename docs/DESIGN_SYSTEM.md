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

## 4. Implementation (apps/web)

Everything lives in `apps/web/src/design-system/` (tokens + globals + components) and is consumed by the
screens in `apps/web/src/screens/`. There is no third-party component library; every control is built
from the tokens above to match the concept board.

### 4.1 Token files

- `tokens.css` — the §2 table verbatim, plus derived tokens: `--fb-purple-strong #6A4BF0`,
  `--fb-violet #A855F7`, `--fb-magenta-deep #C21CB8`, `--fb-green-strong #16A34A`, `--fb-surface-3 #2E2450`,
  `--fb-border-strong rgba(167,139,250,.34)`, `--fb-text-faint #8A81AA` (decorative/large text only),
  gradients (`--fb-gradient-button` `#7457FF → #8250EE → #A746E0` keeps white labels ≥ 4.5:1 everywhere,
  `--fb-gradient-success` `#169047 → #10793A` is darker than `--fb-green` for the same reason while the green
  glow keeps the concept look; `-progress`, `-danger`, `-gold`, `-card`), radius `--fb-radius-xs 8px`, glows
  (`-primary-strong`, `-magenta`, `-green`, `-gold`), a type scale (`--fb-text-xs … -4xl`), a 4 px spacing
  scale, `--fb-touch: 44px`, safe-area aliases (`--fb-safe-*` = `env(safe-area-inset-*)`), motion easings
  (`--fb-ease-out`, `--fb-ease-spring`) and durations (150 / 250 / 450 ms), `--fb-focus-ring` (cyan).
- `global.css` — reset, the concert-glow body background, `.fb-page` shell (`100dvh`, safe-area padding,
  480 px column), focus-visible ring, shared keyframes (`fb-pop-in`, `fb-shake`, `fb-spin`,
  `fb-pulse-soft`), screen/fade transitions and the global `prefers-reduced-motion` override.
- Fonts: `@fontsource-variable/space-grotesk` + `@fontsource-variable/inter`, self-hosted (no CDN).

### 4.2 Component inventory

| Component | Notes |
|---|---|
| `FbLogo` / `FbWordmark` | SVG app icon (gradient square + heartbeat waveform); wordmark "FIRST" + gradient "BEAT". Same SVG feeds `public/favicon.svg` and the PWA icons (`scripts/generate-icons.mjs`). |
| `AppIcon` + `icons.ts` | Inline SVG icon set (≈75 glyphs, 24 px grid, 2 px strokes, Feather/Lucide style). Decorative by default, `label` makes it `role="img"`. No icon font, no `v-html`. |
| `AppButton` | `primary` (gradient + glow), `secondary`, `ghost`, `success` (green, "Kinnita vastus"), `danger`, `gold`; sizes sm/md/lg/xl (44–72 px); `loading` spinner + `aria-busy`. |
| `IconButton` | 44 px minimum, required `label` (aria-label + title), optional badge. |
| `TextField` | `field` layout or `card` layout (icon + small label + large value — answer screen). 16 px input text (no iOS zoom), `autocomplete`/`spellcheck`/`autocapitalize` control, error/hint wired via `aria-describedby`. |
| `AppSelect` | Native `<select>` styled as the concept dropdown (keeps platform accessibility). |
| `AppSegmented` | `radiogroup` with roving focus and arrow keys (clip length 10 / 15 / 20 s). |
| `AppToggle` | `role="switch"`, purple when on (concept), 44 px hit area around the 32 px switch. |
| `AppStepper` | − / value / + with localized labels; used for rounds, times, points. |
| `SettingsRow` | Icon + label (+ hint) + control, the concept's "Mänguseaded" row pattern. |
| `AppCard`, `AppPill`, `ProgressBar` | Glassy card tones (default/raised/accent/success/danger/gold); pills; gradient progress with `role="progressbar"`. |
| `PlayerAvatar` | Emoji on a hue gradient (no photos — D-009), crown badge, DJ badge, online dot, highlight ring. |
| `PlayerList` | Lobby list: avatar, name, "(host)" + gold crown, green presence dot; rows become buttons only where the user can act. |
| `RoundHeader`, `CategoryPill` | "Voor 3 / 15" + gradient progress; category pill ("2000ndad", combinations joined with " + "). |
| `CountdownRing` | Server-synced (`useCountdown` → clock offset), `role="timer"`, turns red in the last seconds. |
| `AudioVisualizer` | **Decorative** concentric rings + rotating cyan/magenta sweeps + glowing waveform glyph. Labelled "Decorative animation (not a live audio analysis)". |
| `EqualizerBars` | Decorative bottom equalizer (deterministic heights). |
| `BuzzerButton` | Giant magenta sphere with outer ring, idle breathe + halo pulse, press ripple, `pointerdown` activation (faster than click) + keyboard (Enter/Space), haptics via `navigator.vibrate`; states `ready`/`pending`/`won`/`locked`/`disabled` (`aria-disabled`, removed from tab order). |
| `CriteriaCards` | Icon + criterion + gold "10p"; awarded (green, awardee avatar, struck points) / closed (dimmed, lock). |
| `LeaderboardList` | Competition ranks, crown for the leader (only once someone has points), ▲▼ rank change from `previousRanks` with spoken labels, "+n" round points, `AnimatedNumber` score count-up, FLIP re-ordering. |
| `AnimatedNumber` | rAF count-up; instant under reduced motion. |
| `QrCode` | `qrcode` → PNG data URL in an `<img>` with alt text. |
| `BottomSheet`, `ConfirmDialog`, `ToastHost` | Teleported sheet (Esc, focus trap, safe-area bottom), promise-based confirm (`useConfirm`), `aria-live` toasts. |
| `effects.ts` | `celebrate()` (canvas-confetti; disabled under reduced motion) and `haptic()` patterns. |

### 4.3 Screens → phases × roles

`RoomStage.vue` renders exactly one screen from the snapshots (`room` store):

| Phase | Player (guesser) | DJ | Host extras | TV (`TvStage.vue`) |
|---|---|---|---|---|
| LOBBY | `LobbyScreen` (players, invite QR/share, sound card, settings summary) | — | Start + blockers, settings editor sheet, kick / make host / pick sound device | QR + code + join URL + avatars |
| DJ_SELECTION | `DjAnnounceScreen` | same ("Sina oled DJ!") | | DJ spotlight |
| TRACK_SELECTION | `WaitingForDjScreen` | `TrackSelectionScreen` (+N points trophy, suggestions w/ year reliability, search, refresh, custom entry) | | "X valib lugu…" + timer |
| PREPARING_PLAYBACK | `PreparingScreen` | manual: `ManualPlaybackPanel` cue card + "Olen valmis" | demo device: `AudioUnlockCard` | visualizer (idle) |
| COUNTDOWN | `CountdownScreen` 3-2-1-KUULA! | manual: "MÄNGI KOHE" at the server time | | giant digits |
| LISTENING / STEAL | `ListeningScreen`: buzzer over the visualizer, clip progress; steal banner + remaining criteria | "Sina oled DJ" + visualizer, or manual PLAY/RESUME prompt | | visualizer + "Kuula ja arva…" |
| BUZZ_LOCKED | `BuzzLockedScreen` ("X vajutas!" / "Sina olid kiireim!") | manual: "PEATA KOHE" banner | | buzzer winner |
| ANSWERING | answering player: `AnsweringScreen`; others: `WaitingForAnswerScreen` | | | "X vastab…" + ring |
| ANSWER_VALIDATION | `ValidationScreen` (checking → ✓/✗ per criterion, +points, shake on wrong) | DJ review cards (submitted vs expected, accept/reject, timeout ring) | | verdict chips |
| TRACK_REVEAL | `RevealScreen` (flip/blur-in art, year + "ligikaudne", attempts, round points, next DJ) | manual: "PEATA LUGU" | | full-width reveal |
| ROUND_COMPLETE | `RoundCompleteScreen` (▲▼, +round points) | | | trophy + big leaderboard |
| GAME_COMPLETE | `FinalResultsScreen` (podium, highlights, rankings, confetti) | | Mängi uuesti / Tagasi ootesaali | podium (read-only) |
| PAUSED / RECOVERING | `SuspendedScreen` (reason, resumes-to phase) | | Jätka / Jäta voor vahele / Vaheta heliseadet | read-only banner |
| ABORTED / kicked / replaced / expired | `SessionEndedScreen` | | | |

The game header (menu → host controls / leave, round progress, my score → leaderboard sheet) sits above
in-game screens; it is hidden on the answer screen to leave room for the keyboard.

### 4.4 Motion & accessibility

- Motion per §3: countdown scale/fade, buzzer breathe/ripple, rotating visualizer, DJ spotlight + avatar
  spin-in, score count-up, green pop / red shake verdicts, reveal flip + blur-in, podium rise + confetti.
  `prefers-reduced-motion: reduce` collapses all CSS animation/transition durations, disables confetti,
  the count-up and buzzer ripples.
- Touch targets ≥ 44 px, visible cyan focus ring (`:focus-visible`), skip link, landmarks, live regions
  for phase changes/toasts, `role="timer"`/`progressbar`/`switch`/`radiogroup` semantics, every icon-only
  control labelled. Measured contrast: muted text 7.0:1 on `--fb-surface`, faint 4.9:1, gold 9.6:1; white on the primary
  gradient 4.6–5.0:1 and ≈ 4.7:1 on the success gradient behind the label (4.1–5.5:1 across it); white on the buzzer ≈ 3.9:1 (large bold text, ≥ 3:1).
- Layout: mobile-first 480 px column, `100dvh`, safe-area insets, sticky bottom action bars; TV uses
  `clamp()`/viewport units for 720p–4K.

### 4.5 Dev screen gallery

`/dev/screens` (registered only when `import.meta.env.DEV`; tree-shaken from production builds) renders
every screen from fixtures in `src/dev/fixtures.ts` through the real components (`?s=<id>&lang=en`).
`node apps/web/scripts/screenshots.mjs --base http://localhost:5173 --out <dir>` captures all fixtures and
public pages at 390×844 @2x (phone) and 1920×1080 (TV) with Playwright for comparison against
`design/ui-ux-concept.png`.
