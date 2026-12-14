# FIRSTBEAT — Testing Strategy

_Last updated: 2026-12-14 (Agent E — QA & integration)_

FIRSTBEAT is a real-time, server-authoritative multiplayer game. Most of its risk lives in pure
logic (answer matching, scoring, buzzer arbitration, the room state machine), so most tests are fast,
deterministic unit tests of pure packages. A smaller integration layer drives the real server over
HTTP + Socket.IO, and a thin end-to-end layer drives real browsers — several at once — through the
built production app.

## 1. Test pyramid

```
                 ┌──────────────────────────────┐
   E2E           │ Playwright, real browsers     │  28 tests in 3 projects (tests/e2e)
                 │ 3–5 devices per test          │
                 ├──────────────────────────────┤
   Integration   │ Fastify + Socket.IO server    │  apps/server (in-process server, socket.io-client,
                 │ in-process, fake clock        │  fake providers/clock; Postgres when DATABASE_URL)
                 ├──────────────────────────────┤
   Unit          │ pure engines, providers,      │  packages/*, apps/web (Vitest, jsdom for the web)
                 │ stores, components            │
                 └──────────────────────────────┘
```

| Layer | Runner | What it proves | Speed |
|---|---|---|---|
| Unit | Vitest | Rules are right: matching, scoring, arbitration, every phase transition, privacy of snapshots, clip windows, catalog data, client stores | seconds |
| Integration | Vitest + in-process server | The server wires engines, sessions, rate limits, playback routing and persistence correctly; protocol + privacy over a real socket | seconds |
| E2E | Playwright | Real browsers, real build, real timers: the screens each role sees, multi-device races, reconnects, TV mode, mobile layout, i18n | minutes |

Rules that apply to every layer: engine tests inject `now`, `rng` and ids (seeded) — never wall-clock
or `Math.random()`; tests never rely on sleeps when a state can be awaited; no test shares a room
with another test.

## 2. Unit and integration tests (Vitest)

Counts below are from running each package's suite on 2026-12-14 (`pnpm --filter <pkg> test`).
Test files live in `<package>/test/*.test.ts`.

| Package | Test files | Tests | Notes |
|---|---:|---:|---|
| `packages/shared` | 1 | 11 | `shared.test.ts` |
| `packages/answer-engine` | 6 | 409 | `normalize`, `similarity`, `title`, `artist`, `year`, `evaluate` |
| `packages/scoring-engine` | 2 | 74 | `award`, `results` |
| `packages/buzzer-engine` | 1 | 20 | incl. a 500-iteration concurrency simulation |
| `packages/game-engine` | 11 | 125 | `transitions`, `validation`, `happy-path`, `round`, `dj-rotation`, `suspension`, `connections`, `timers`, `privacy`, `regressions`, `fuzz` |
| `packages/music-intelligence` | 1 | 31 | `clip-selection` |
| `packages/music-provider` | 0 | 0 | contracts only (types), exercised through the providers and the server |
| `packages/provider-mock` | 3 | 48 | `builtin-catalog`, `catalog-data`, `playback-adapters` |
| `packages/provider-spotify` | 4 | 62 | `auth`, `catalog`, `config`, `playback` (fake `fetch`) |
| `apps/server` | 5 | 105 (103 + 2 skipped) | `units`, `server`, `game-flow`, `hardening`, `postgres` (the 2 skips: no `DATABASE_URL`) |
| `apps/web` | 7 | 61 | `room-store`, `playback-store`, `buzzer`, `leaderboard`, `format`, `i18n`, `synth-math` (jsdom) |
| **Total** | **41** | **946** | 944 pass + 2 Postgres tests skipped without a database |

Run everything with `pnpm test` (Turborepo), one package with `pnpm --filter @firstbeat/<name> test`.

What each covers:

- **shared** — zod schemas (payload validation, settings bounds, sanitization of names/room names,
  emoji-only avatars), category combination rules, clock-offset estimation, seeded rng.
- **answer-engine** — normalization (diacritics, punctuation, articles, version info like
  "Remastered"), OSA fuzzy similarity, title and artist matching (aliases, featured artists, typed
  credits), year parsing and tolerance, verdicts `correct | close | incorrect`.
- **scoring-engine** — per-criterion awards, speed bonus, wrong-answer penalty (never below 0),
  competition ranking, end-of-game statistics and highlights.
- **buzzer-engine** — atomic first-buzz arbitration, window open/close/too early/too late,
  eligibility, idempotent duplicates, per-player rate limit, a randomized concurrency simulation.
- **game-engine** — the whole room state machine: transition table, every command's validation order,
  rounds end-to-end, steal, DJ review, DJ rotation rules, pause/recovery, host migration,
  connections, restart recovery, timers (late ticks give the same timeline), **privacy of public and
  private snapshots**, regression cases, and a randomized command fuzzer that must never break an
  invariant.
- **music-intelligence** — duration-aware, seeded, non-repeating clip windows.
- **provider-mock** — curated catalog integrity (no duplicates, valid years/categories), suggestion
  and search behaviour, demo synth spec and manual cue adapters.
- **provider-spotify** — PKCE auth, catalog and Connect playback against a fake `fetch`; factories
  refuse to run unless gameplay is explicitly enabled (policy gate).
- **server** — REST routes (create/join/spectate/health/providers, uniform `ROOM_NOT_FOUND`,
  rate limits, per-IP caps), socket gateway (auth by token only, payload validation, session
  replacement), full game flows over real sockets with a manual clock, playback routing, hardening
  cases, and the Postgres repository.
- **web** — room store (snapshot ordering, reconnect, acks/timeouts) with a fake socket, playback
  store (autoplay unlock, reports), buzzer component, leaderboard, formatting, i18n key parity
  between `et` and `en`, synth scheduling math.

### Postgres

`apps/server/test/postgres.test.ts` runs only when `DATABASE_URL` is set (otherwise it is skipped, so
`pnpm test` works without Docker):

```bash
docker compose up -d postgres
DATABASE_URL=postgres://firstbeat:firstbeat_local_only@127.0.0.1:5432/firstbeat pnpm --filter @firstbeat/server test
```

It checks idempotent migrations and storing/loading rooms, sessions and results. It was verified once
against a live `postgres:17` container, together with a manual restart-recovery smoke test (server
restarted mid-game → room restored in `RECOVERING (server_restart)` → host resumes). The E2E suite
always runs in memory.

## 3. End-to-end tests (Playwright, `tests/e2e`)

### Running

```bash
# once per machine (downloads the browser builds that Playwright 1.66 expects)
cd tests/e2e && npx playwright install chromium webkit

pnpm test:e2e                                    # everything, from the repo root
pnpm --filter @firstbeat/e2e test -- --project=mobile-chromium
pnpm --filter @firstbeat/e2e test -- specs/04-scoring-steal.spec.ts
cd tests/e2e && npx playwright show-report       # HTML report (traces + screenshots on failure)
```

`playwright.config.ts` starts its own server (`webServer`): it builds the web app (`vite build`) and
the server bundle (esbuild), then runs the **production** entry point `apps/server/dist/index.js` on
`127.0.0.1:4310` serving `apps/web/dist` (`WEB_DIST_DIR`). The environment is fixed by the config:

| Variable | Value | Why |
|---|---|---|
| `FIRSTBEAT_FAST_TIMERS` | `1` | DJ announce 0.6 s, countdown 1.5 s, buzz-locked 0.5 s, answer result 0.8 s, reveal 2 s, round complete 1 s. Clip length and answer time still come from the room settings. |
| `RATE_LIMIT_ROOM_ENTRY_PER_MINUTE`, `MAX_ROOMS_PER_IP`, `MAX_SOCKETS_PER_IP`, `RATE_LIMIT_FAILED_LOOKUPS_PER_MINUTE` | `10000` | every simulated player, room and TV comes from 127.0.0.1 |
| `DATABASE_URL` | empty | in-memory rooms, even if a developer `.env` sets a database |
| `NODE_ENV` / `LOG_LEVEL` | `production` / `warn` | production code paths, quiet logs |

`reuseExistingServer` is on outside CI: if something already listens on :4310 it is reused **without
rebuilding** — stop stale servers first (or set `CI=1`). `E2E_PORT` / `E2E_BASE_URL` override the
address, `E2E_WORKERS` the worker count (default 1).

### Projects and browsers

| Project | Device | Specs |
|---|---|---|
| `mobile-chromium` | Pixel 7 profile (412×839, touch, DPR 2.625), Chromium with `--autoplay-policy=no-user-gesture-required` | all except the TV spec |
| `mobile-webkit` | iPhone 14 profile (390×664, touch, DPR 3), WebKit | all except the TV and API specs |
| `tv` | Desktop Chrome at 1920×1080 (players on phone-sized contexts) | `08-tv.spec.ts` |

Browser install: `npx playwright install chromium webkit` downloads Chromium 1259 (Chrome for
Testing 160) and WebKit 2405. If the exact Chromium build cannot be downloaded (offline machine),
set `PLAYWRIGHT_CHROMIUM_PATH` to any cached Chromium or `chrome-headless-shell` binary (e.g.
`~/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`);
the config passes it as `launchOptions.executablePath`. WebKit has no such fallback.

### How the tests drive the game

- **One browser context per device** (`helpers/game.ts` → `Table`), so each phone has its own
  localStorage: its own profile and session token, exactly like separate phones. Profiles are seeded
  through `localStorage` except where the profile flow itself is under test. Every test creates its
  own room; tests run one at a time (`workers: 1`) because each drives 3–5 live contexts against
  real-time phase timers.
- **Everything goes through the UI**: create-room form (demo playback, minimum clip 5 s, minimum
  answer time 5 s — 15 s in the reconnect spec so a page reload fits —, minimum selection time 10 s,
  year criterion off → title 10p + artist 5p, automatic validation), `/join/<code>` invite links, the lobby start button, the DJ's suggestion list, the
  buzzer, the answer form, host menu and results buttons. The DJ's chosen title/artist are read from
  the DJ's own screen and typed by guessers.
- **Screens** are identified by `data-screen` on `.fb-stage` (RoomStage's phase × role mapping) and
  `data-phase` on the TV stage; everything else uses roles, labels and text. UI strings come from
  `apps/web/src/i18n/locales/{et,en}.json` (`helpers/i18n.ts`), so tests follow copy changes and run
  in Estonian by default.
- **Demo sound**: the host's phone (or the TV) is the demo playback device; the test taps the
  "Tap to enable sound" card like a user. Chromium additionally runs with the autoplay flag.
- **Buzzer**: pressed with real pointer input (`click`/`tap` with `force`, because its idle "breathe"
  animation never satisfies Playwright's stability check; the press still lands at its centre).
- **Privacy probes** (`helpers/privacy.ts`): every guesser/TV device records every Socket.IO payload
  it receives (WebSocket frames and long-polling responses), and the tests scan the DOM text plus
  every attribute value. Before the reveal neither may contain the selected title (or a ≥5-character
  artist); after the reveal the title must show up (so the probe is not vacuous).
- **Waiting**: always on UI state (`expect(...).toHave…`, `expect.poll` over several devices) — no
  fixed sleeps. Short phases (2 s reveal) are asserted right after the action that produces them.
- **Failure artifacts**: traces (`retain-on-failure`), plus a full-page screenshot of every device of
  the failing test attached to the report. Uncaught page errors in any device fail the test.

### Specs

| Spec | Scenario |
|---|---|
| `01-lobby` | Host with no profile goes landing → profile → create; three players join (two via `/join/<code>`, one typing the code); every lobby shows all four players, exactly one host crown, three green online dots, "(you)" on the own row, QR image + code; only the host can start. Host removes a player: the removed device is told, lists update. |
| `02-dj-selection-privacy` | Start moves every device out of the lobby without navigation; one DJ on the pick screen, others "<DJ> is picking…", no candidate list; the DJ finds a song with the search box ("Rocket Man (I Think It's Going to Be a Long, Long Time)" — the longest track id in the catalog, a regression case); after lock-in the title/artist never appear in any guesser's or the TV's DOM or received traffic through preparing → countdown → listening → answering; the reveal shows the title everywhere. |
| `03-simultaneous-buzz` | Three guessers press at the same moment (`Promise.all`); exactly one answering screen, the other guessers and the DJ see "<winner> is answering…", the TV agrees. |
| `04-scoring-steal` | First buzzer answers only the title (+10); steal opens for the artist only, the first answerer's buzzer is disabled, the DJ's criteria card shows the title awarded; the stealer's form offers only the artist (+5); reveal "everything guessed", +10/+5; totals carry into round 2. |
| `05-winner-takes-dj` | The guesser who is *not* next in seat order wins round 1 → reveal names them next DJ; in round 2 they pick (with "+15 points!") and everyone else waits for them. |
| `06-reconnect` | Lobby: closing a tab shows the player offline, reopening `/room/<code>` (same storage) brings the same seat back online. Mid-round: a guesser drops during track selection, comes back during the clip on the current screen and round, buzzes, reloads during answering, lands on the answer screen again and scores. |
| `07-results-play-again` | One-round game → podium (winner #1 with 15p, others 0p), winner/"X won!" headline, host-only Play Again / Back to lobby; Play Again starts game 2 in the same room with scores reset; host ends it from the in-game menu (confirm dialog); Return to Lobby keeps the room and players. |
| `08-tv` (`tv` project) | TV lobby: QR, code, join URL, avatars; host makes the TV the demo sound device and the TV enables sound; leaderboard, round "1 / 2", category pill, criteria cards with points; no buzzer, never the title before the reveal (DOM + traffic); reveal with artist and next DJ; leaderboard carries 15p into round 2. |
| `09-mobile-viewport` | Small phone (360×640) and the project's phone profile: no horizontal overflow on landing, create, join, lobby, pick, waiting, listening (guesser and DJ), answering, reveal, results; the buzzer is fully on screen without scrolling and its centre is hit-testable; a touch tap buzzes. |
| `10-i18n` | Estonian by default (`<html lang="et">`), switch to English, persisted across reload and a second tab; profile → create → lobby in English while an Estonian player in the same room keeps Estonian; switch back. Tagline "Pick. Buzz. Win." is never translated. |
| `api` | `/api/health` (in-memory, no room count), byte-identical `ROOM_NOT_FOUND` for unknown/malformed/over-long codes on join and spectate, create → join → resume returns the same player, case-insensitive codes, Spotify gated and demo never "real audio", SPA fallback, JSON 404s, CSP and `nosniff` headers. |

### Current results and flakiness record (2026-12-14, MacBook Air, `workers: 1`)

28 tests: 16 in `mobile-chromium`, 11 in `mobile-webkit`, 1 in `tv`. A full run takes about 4.3 min
including the build.

| Run | Code under test | Result |
|---|---|---|
| 1–2 | committed server fixes + E2E web hooks | 28 / 28 passed (both runs) |
| 3 | same | 27 / 28: `02-dj-selection-privacy` (chromium) failed. **Not a flaky test:** the DJ picked "Gonna Make You Sweat (Everybody Dance Now)", whose track id is longer than 64 characters, and the server rejected `dj:selectTrack` with `INVALID_PAYLOAD`. Fixed in `packages/shared` (see below); the spec now picks the longest-id track through the search box so the case is always covered. |
| 4–5 | with the fix | 28 / 28 passed (both runs) |

Product bugs found by the suite (all fixed):

- **Long track ids could not be selected.** `djSelectTrackSchema` capped `candidateId` at 64 characters,
  but built-in ids embed an artist + title slug: 2 of 646 tracks
  (`builtin:elton-john-rocket-man-i-think-its-going-to-be-a-long-long-time`, `builtin:c-c-music-factory-gonna-make-you-sweat-everybody-dance-now`)
  were suggested but rejected when the DJ confirmed. They were auto-selected only when the timer ran
  out. Track ids now allow 160 characters (unit test added in `packages/shared`).
- **Custom clip length could not go below 20 s.** In the create/settings form, stepping the
  "Other" clip length down hid the stepper as soon as it passed 20, 15 or 10 s, so 5–9 s (allowed by
  the schema) and in-between values could not be chosen. "Other" now stays selected while stepping.
- **Sideways overflow on 360 px phones.** The decorative visualizer's rotating sweep widened the
  listening screen by about 13 px, so mobile Chromium zoomed the page out. The page shell now uses
  `overflow-x: clip`.

## 4. Manual / not automated (known gaps)

- **Real devices**: iOS Safari audio unlock on a physical iPhone (silent switch, Low Power Mode,
  AirPlay/Bluetooth latency), Android Chrome autoplay, `navigator.vibrate` haptics (no-op in desktop
  browsers and absent on iOS), camera QR scanning (`BarcodeDetector` + camera permission) and PWA
  install / offline shell. Emulated device profiles cover layout and touch input only.
- **Manual playback mode live flow**: the DJ's cue card, "PLAY NOW / PAUSE / RESUME / STOP" prompts and
  the human-reported readiness are covered by unit/integration tests, not by E2E (the E2E suite uses
  demo playback because nobody can press play on a real speaker in CI).
- **Network-drop simulation**: E2E disconnects by closing/reloading tabs. Flaky radio links, long
  offline periods (`context.setOffline`), Socket.IO ping-timeout detection, polling↔WebSocket
  transport fallback and server restarts with Postgres are not automated.
- **DJ review of close answers** (`validation: dj_review`), pause/resume, skip round, host migration,
  spectator limits and the playback-device-lost `RECOVERING` path are covered in the engine and server
  suites, not in E2E.
- **Spotify** gameplay is disabled by policy; its adapters are tested against a fake API only.
- **Load**: no soak/load test (rooms are small; the server keeps full snapshots per change).
- **Accessibility**: tests use roles/labels throughout (which catches unlabelled controls they touch),
  but there is no automated axe audit or screen-reader run.
- **Visual regression**: none; `apps/web/scripts/screenshots.mjs` captures every screen for manual
  comparison with `design/ui-ux-concept.png`.
