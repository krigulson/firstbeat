# FIRSTBEAT — Project Status

_Last updated: 2026-12-13 (Phase 2 kickoff)_

| Area | Status | Notes |
|---|---|---|
| Monorepo & tooling | ✅ done | pnpm 12, turbo, TS 6.0 strict, ESLint 10, vitest 5 |
| Shared contracts | ✅ done | types, protocol, schemas, categories, settings, clock sync |
| Answer engine | ✅ implemented | normalization, OSA fuzzy matching, aliases, featured artists, year tolerance — 409 tests |
| Scoring engine | ✅ implemented | awards, speed bonus, penalty, ranking, game stats — 74 tests |
| Buzzer engine | 🚧 in progress | Agent A2 |
| Game engine | 🚧 in progress | Agent A2 |
| Music intelligence | 🚧 in progress | Agent C |
| Built-in catalog / demo / manual providers | 🚧 in progress | Agent C |
| Spotify provider | 🚧 in progress (gated) | Agent C — gameplay disabled by policy |
| Server | 🚧 in progress | Agent B |
| Web app | 🚧 in progress | Agent D |
| E2E tests | ⏳ pending | Agent E |

## Known limitations
- Spotify-backed gameplay is not available (policy). See docs/SPOTIFY_FEASIBILITY.md.
- Demo playback is synthesized placeholder audio, not real music.
