# FIRSTBEAT — Project Status

_Last updated: 2026-12-14 (Phase 5 complete — initial release candidate)_

## Quality gates (last run 2026-12-14)

| Gate | Result |
|---|---|
| `pnpm typecheck` | ✅ 12/12 packages, strict |
| `pnpm lint` | ✅ clean |
| `pnpm test` | ✅ 944 passed, 2 skipped (Postgres tests need `DATABASE_URL`; verified once against postgres:17) |
| `pnpm build` | ✅ web (PWA) + server bundle |
| `pnpm test:e2e` | ✅ 28/28 — mobile Chromium (Pixel 7), mobile WebKit (iPhone 14), TV 1920×1080; 4.2 min |

## Components

| Area | Status | Notes |
|---|---|---|
| Monorepo & tooling | ✅ | pnpm 12, turbo, TS 6.0 strict, ESLint 10, vitest 5, Playwright 1.66 |
| Shared contracts | ✅ | types, protocol, zod schemas (sanitized text, emoji-only avatars), categories, settings, clock sync — 11 tests |
| Answer engine | ✅ | normalization, OSA fuzzy matching, aliases, featured artists, year tolerance — 409 tests |
| Scoring engine | ✅ | awards, speed bonus, penalty, ranking, game stats — 74 tests |
| Buzzer engine | ✅ | atomic first-buzz arbitration, idempotency, rate limit, bounded bookkeeping — 20 tests |
| Game engine | ✅ | full state machine, DJ rotation, steal, DJ review, pause/recovery, restart recovery, host migration, spectators, privacy — 125 tests incl. seeded fuzz |
| Music intelligence | ✅ | duration-aware seeded clip windows, strategy registry, version-specific markers — 31 tests |
| Built-in catalog / demo / manual providers | ✅ | 646 curated tracks (36 Estonian), per-round random demo synth spec (not derived from the track), manual cue adapter — 48 tests |
| Spotify provider | ⛔ implemented, disabled | PKCE auth (state bound to cookie), catalog, Connect playback; tested against fake fetch only; factories throw unless `SPOTIFY_GAMEPLAY_ENABLED=true` — 62 tests |
| Server | ✅ | Fastify REST + Socket.IO, sessions (hashed tokens), runtimes, playback routing, per-IP caps, lookup throttle, trusted-proxy rules, CSP, in-memory + Postgres — 103 tests |
| Web app | ✅ | Vue 3 PWA, ~30 design-system components, all screens per phase × role, TV mode, demo synth, manual DJ prompts, et/en — 61 tests |
| E2E | ✅ | 28 Playwright specs incl. simultaneous buzz, steal, winner-takes-DJ, reconnect, play again, TV privacy, small phones, i18n |

## Definition of done (initial release)

| Criterion | Status |
|---|---|
| Multiple players join a shared room | ✅ E2E 01 |
| Host participates as a normal player | ✅ engine + E2E |
| DJ rotation works automatically | ✅ 4 rules, E2E 05 |
| Music categories drive track selection | ✅ built-in catalog filters (decade reliable; genre/region/theme curated = approximate) |
| Music Engine selects valid clip positions | ✅ property tests |
| Buzzer resolves competing requests correctly | ✅ 500-iteration sim + socket test + E2E 03 |
| Answers validated and scored | ✅ |
| Stealing works | ✅ E2E 04 |
| Reconnect and recovery work | ✅ E2E 06; restart recovery tested with Postgres |
| TV Mode works | ✅ E2E 08 |
| Final results and rematches work | ✅ E2E 07 |
| UI closely follows the approved design | ✅ screen-by-screen comparison (DESIGN_SYSTEM.md §4); deliberate deviations listed there |
| Estonian and English localization | ✅ key-parity test + E2E 10 |
| Core automated tests pass | ✅ |
| Production builds succeed | ✅ |
| Provider capabilities and authorization documented | ✅ MUSIC_PROVIDER_ARCHITECTURE.md, SPOTIFY_FEASIBILITY.md |
| Development playback and real playback clearly distinguished | ✅ demo labelled synthesized everywhere; `isRealAudio` in state |

**Streaming gameplay via a provider API is NOT complete** — Spotify's Developer Policy prohibits games
(see SPOTIFY_FEASIBILITY.md). Real music is played in **manual** mode by the DJ from their own source.

## Independent reviews

Two independent reviews (game logic & races; security & privacy) reported 21 verified findings
(2 high + 1 high, 6 medium, the rest low). All were fixed with regression tests (engine: 30 new tests,
server: 25 new hardening tests). Highlights: buzz-ledger DoS while paused, restart fast-forward through
downtime, back-dated DJ grace timers, demo synth spec fingerprinting tracks, per-IP room exhaustion,
spoofable X-Forwarded-For with `TRUST_PROXY=true`.

## Known limitations & not verified

- Not tested on real devices: iOS Safari audio unlock, haptics, in-app QR scanning (needs HTTPS), PWA
  install/offline (needs HTTPS).
- Manual playback mode and DJ review of ambiguous answers are covered by unit/integration tests and the
  screen gallery, not by a live E2E flow.
- Network drops are tested as tab close/reload, not as packet loss / transport fallback.
- Catalog: 36 Estonian songs (target 40); Country + 2010s has only 2 tracks; many durations are
  approximate placeholders; genre/region/theme tags are curated judgement calls.
- In-memory rate limiters and room registry → single server instance only.
- No load, accessibility-audit (axe) or visual-regression testing.
