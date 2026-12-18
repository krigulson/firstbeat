# FIRSTBEAT — Project Status

_Last updated: 2026-12-18 (playtest feedback, stages 1–3 — D-024)_

## Quality gates (last run 2026-12-18)

| Gate | Result |
|---|---|
| `pnpm typecheck` | ✅ 14/14 packages, strict |
| `pnpm lint` | ✅ clean |
| unit + integration tests | ✅ 1069 passed, 2 skipped (Postgres tests need `DATABASE_URL`) — answer 414, game engine 153, server 138, Spotify 88, web 78, scoring 74, mock 48, music-intelligence 31, buzzer 20, shared 11, MusicBrainz 8, Wikipedia 6 |
| `pnpm build` | ✅ web (PWA) + server bundle |
| `pnpm test:e2e` | ✅ 34/34 — mobile Chromium (Pixel 7), mobile WebKit (iPhone 14), TV 1920×1080; 5.3 min |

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
| Spotify provider | 🧪 implemented, off by default; switched on locally by the owner for experiments (D-014) | PKCE auth (state bound to cookie), one-time connect link for the server computer, catalog, Connect playback that finds built-in songs on Spotify, lobby setup card; tested against fake fetch and fake gates only — **never run against a real Spotify account** |
| MusicBrainz years | 🧪 implemented (D-015) | Original release year for Spotify tracks; tested with fake fetch and spot-checked live (Bohemian Rhapsody 1975, Rocket Man 1972, Mere lapsed 1998; "Eesti muld ja Eesti süda" is credited to Ruja in MusicBrainz → falls back to the Spotify year). MusicBrainz often answers 503 "busy" → the Spotify year is used, marked ≈ |
| Spotify sign-in popup, LAN join links, TV help | ✅ implemented (D-016) | Browser-checked with Playwright: popup opens and goes to Spotify sign-in, result page closes the popup itself, join link/QR/TV use the LAN IP when the page is on localhost; AirPlay/Chromecast are system features, explained in the lobby (not testable here) |
| TV mode on old TV browsers (Chromium 79) | ✅ (D-017) | Verified in real Chromium 79 (container): all TV phases render, no script errors |
| One-click "Show on TV" (LG webOS) | ✅ (D-017) | Server/unit tests + end-to-end against a fake webOS TV; works with the owner's LG TV |
| Lite effects for TVs | ✅ (D-018) | Measured in CPU-limited Chromium 79: listening 5 → 46 fps, buzz on screen 288 → 101 ms; automatic on TV browsers, toggle in TV mode |
| TV + Spotify sound via TV/soundbar | ✅ owner-verified | Mac → AirPlay "Use As Separate Display" to the LG TV, TV-mode window fullscreen there, Mac's Spotify as the device: sound through TV → soundbar; owner reports computer, phone and TV perfectly in sync. The TV's own Spotify app cannot be used while the TV browser shows TV mode (webOS keeps one app in front) |
| Auto DJ | ✅ (D-020) | Engine (4 tests), server game flow (demo + Spotify with a missing song skipped), Playwright spec 12; needs demo or Spotify playback |
| Estonian wording review | ✅ (D-021) | Leaderboard = "Edetabel", anglicisms replaced, plural forms, Estonian quotes |
| Spotify account per server, setup before the room | 🧪 (D-022) | Tests with fakes + browser check of the create screen; not yet with the real account |
| Spotify categories (genre tags) | 🧪 (D-022) | Unit tests with a fake Spotify; whether Spotify's `genre:` filter still answers for e.g. estonian-pop is unverified — the server log shows each query's hit count, curated fallback otherwise |
| Seek when a device ignores the start position | 🧪 (D-022) | Unit tests |
| Own Spotify playlists as song source | 🧪 (D-023) | Unit/server tests with fakes, browser check of the picker; needs one Spotify reconnect for the new permission; not yet with the real account |
| Estonian quick sub-categories | ✅ (D-023) | Browser-checked |
| Silent clip cue-in (no audible jump) | 🧪 (D-024) | Unit tests with a fake Spotify; not yet heard with the real desktop app |
| Host changes timing mid-game | ✅ (D-024) | Engine + server tests |
| Friendlier typo matching | ✅ (D-024) | Answer-engine tests (414) |
| Players vote on near misses / disputes at the reveal | ✅ (D-024) | Engine (13 tests) + server socket test; phone/TV vote cards typechecked, not yet tried by real players |
| Song plays on during reveal + round summary, fades out after | 🧪 (D-024) | Engine, server and Spotify (fake) tests; not yet heard with the real Spotify app |
| Emoji reactions | ✅ (D-024) | Server socket test (broadcast, allowed set, spectators refused, rate limit); phone/TV layers checked in the screen gallery |
| Sound effects (TV on, phones optional) | 🧪 (D-024) | Store/synth unit tests with a fake AudioContext; not yet listened to on the TV |
| Background music between songs | ✅ (D-024) | Store tests + TV Playwright spec (plays in the lobby after a tap, silent by the clip); placeholder CC0 tracks, to be swapped |
| "Did you know?" facts at the reveal (Wikipedia) | ✅ (D-024) | Provider tests with fake fetch + live check of 5 songs; server test (hidden until the reveal) |
| Multiple-choice answers (6 options, year stepper) | ✅ (D-024) | Option builder unit tests; server test (only the answerer gets them, same points); phone UI checked at 412 and 360 px |
| "Ütle valjusti" answer style | ✅ (D-024) | Engine tests + Playwright spec 13 (Chromium + WebKit): say it, vote it right at the reveal |
| "Minu järjekord" DJ queue | ✅ (D-024) | Server test (own results only, search lock, use on DJ turn) + Playwright spec 14 (Chromium + WebKit) |
| Livelier TV: streaks 🔥, round intro, buzz flash | ✅ (D-024) | Engine streak test; TV visuals checked in the screen gallery |
| Game songs in the results + save as Spotify playlist | 🧪 (D-024) | Provider tests with fake Spotify (create, fallbacks, skipped songs), server test (host only, after the game); needs one Spotify reconnect; not yet tried with the real account |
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

**Streaming gameplay via a provider API is NOT verified** — Spotify's Developer Policy prohibits games
(see SPOTIFY_FEASIBILITY.md). The owner switched Spotify on locally for private experiments (D-014); the
whole flow exists in code and in automated tests with fakes, but has not been tried with a real Spotify
account, device or network. Real music is otherwise played in **manual** mode by the DJ.

## Independent reviews

Two independent reviews (game logic & races; security & privacy) reported 21 verified findings
(3 high, 6 medium, the rest low). All were fixed with regression tests (engine: 30 new tests,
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
