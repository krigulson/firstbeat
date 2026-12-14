# FIRSTBEAT — Project Status

_Last updated: 2026-12-13 (Phase 2 kickoff)_

| Area | Status | Notes |
|---|---|---|
| Monorepo & tooling | ✅ done | pnpm 12, turbo, TS 6.0 strict, ESLint 10, vitest 5 |
| Shared contracts | ✅ done | types, protocol, schemas, categories, settings, clock sync |
| Answer engine | ✅ implemented | normalization, OSA fuzzy matching, aliases, featured artists, year tolerance — 409 tests |
| Scoring engine | ✅ implemented | awards, speed bonus, penalty, ranking, game stats — 74 tests |
| Buzzer engine | ✅ implemented | atomic first-buzz arbitration, idempotency, rate limit — 15 tests (500-iteration concurrency sim) |
| Game engine | ✅ implemented | full state machine, DJ rotation, steal, review, pause/recovery, host migration, privacy — 95 tests incl. fuzz |
| Music intelligence | ✅ implemented | duration-aware seeded clip windows, strategy registry, version-specific markers — 31 tests |
| Built-in catalog / demo / manual providers | ✅ implemented | 646 curated tracks (36 Estonian), per-round random demo synth spec (not derived from the track), manual cue adapter — 48 tests |
| Spotify provider | ⛔ implemented, disabled | PKCE auth, catalog, Connect playback tested against fake fetch only; factories throw unless SPOTIFY_GAMEPLAY_ENABLED=true — 62 tests |
| Server | ✅ implemented | Fastify REST + Socket.IO gateway, sessions, runtimes, playback routing, rate limits, in-memory + Postgres repos — 103 tests incl. 25 hardening regressions; Postgres repo verified against a live postgres:17 container (2 tests + restart-recovery smoke test) |
| Web app | ✅ implemented | Vue 3 PWA, ~30 design-system components, all screens per phase × role, TV mode, demo synth, manual DJ prompts, et/en — 61 tests; live 3-context game verified in Chromium |
| E2E tests | ⏳ pending | Agent E |

## Known limitations
- Spotify-backed gameplay is not available (policy). See docs/SPOTIFY_FEASIBILITY.md.
- Demo playback is synthesized placeholder audio, not real music.
