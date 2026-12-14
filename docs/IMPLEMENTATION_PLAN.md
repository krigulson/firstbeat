# FIRSTBEAT — Implementation Plan

## Phases
| Phase | Scope | Status |
|---|---|---|
| 0 Discovery | Environment, design reference, Spotify policy & API research, dependency verification | done |
| 1 Foundation | Monorepo (pnpm + turbo), shared contracts, engine/provider contracts, tooling, docs skeleton | done |
| 2 Parallel core | A1 answer+scoring · A2 game+buzzer engine · B server · C providers+intelligence · D web UI | done |
| 3 Integration | Wire web ↔ server, resolve contract mismatches, end-to-end happy path | done |
| 4 Visual polish | Screen-by-screen comparison with `design/ui-ux-concept.png`, motion, a11y | done (see DESIGN_SYSTEM.md §4) |
| 5 QA | Typecheck, lint, unit, integration, Playwright multiplayer E2E, builds, independent reviews | done |

## Workstreams & file ownership (Phase 2)
Agents edit only the paths they own. Shared files (`packages/shared`, contracts, root config,
`pnpm-lock.yaml`, `package.json` files) belong to the Lead; agents request changes instead of editing.

| Agent | Owns |
|---|---|
| A1 — Answer & Scoring | `packages/answer-engine/**`, `packages/scoring-engine/**` |
| A2 — Game & Buzzer engine | `packages/game-engine/**` (except `src/contract.ts`), `packages/buzzer-engine/**`, `docs/GAME_STATE_MACHINE.md` (corrections) |
| B — Multiplayer server | `apps/server/**` |
| C — Providers & Intelligence | `packages/music-intelligence/**`, `packages/provider-mock/**`, `packages/provider-spotify/**`, `docs/MUSIC_PROVIDER_ARCHITECTURE.md`, `docs/SPOTIFY_FEASIBILITY.md` |
| D — UI/UX | `apps/web/**`, `docs/DESIGN_SYSTEM.md` |
| E — QA (Phase 5) | `tests/e2e/**`, `docs/TESTING_STRATEGY.md` |

## Integration checkpoints
1. A1 done → A2 runs engine tests against real answer/scoring engines.
2. A2 + C done → B runs server integration tests with the real engine and built-in catalog.
3. B + D done → Lead connects the web app to the live server; manual smoke test in a browser.
4. E writes Playwright multi-context scenarios; reviewers audit; fixes; final quality gates.

## Key risks
- Spotify policy forbids games → Spotify gameplay disabled; demo + manual playback modes deliver the game.
- Mobile autoplay restrictions for demo audio → controller must unlock audio with a user gesture.
- Network latency fairness → documented; server receive order decides; latency shown for diagnostics.
- Clock skew → NTP-style offset estimation; deadlines always server timestamps.
