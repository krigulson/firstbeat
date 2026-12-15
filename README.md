# FIRSTBEAT

**Pick. Buzz. Win.** — the social music guessing game.

Friends gather around one shared speaker and join a room on their phones. Each round one player is
the **DJ** and picks a song; a short clip plays; everyone else races to hit the buzzer and name the
**title**, **artist** and **year**. The round's winner becomes the next DJ. The host plays too.

Browser-based, mobile-first, installable as a PWA, no accounts. Estonian (default) and English.

![Concept](design/ui-ux-concept.png)

## Quick start

Requirements: **Node.js 22** (`.nvmrc`), **pnpm 12** (`corepack enable` or a global pnpm).
Docker is optional (only for PostgreSQL).

```bash
nvm use 22            # or put Node 22 first on PATH
pnpm install
pnpm dev              # server on :3001 + web app on :5173 (hot reload)
```

Open http://localhost:5173, create a room, and open the join link (or a second browser profile) to
add players. With fewer than two people you can still click through the lobby, but a game needs
at least two players.

### Play with friends on your home network

```bash
pnpm build
pnpm start            # production server on :3001, serves the built web app
```

Friends on the same Wi-Fi open `http://<your-computer's-LAN-IP>:3001`; the lobby's QR code and join
link always use that LAN address, even if you opened the game as `localhost`.

**TV:** with an LG webOS TV on the same network, the host's lobby shows **Show on TV**: one click
opens TV mode in the TV's browser (the first time the TV asks you to allow it). Otherwise see the
lobby's "How to show it on a TV?" (AirPlay screen mirroring, Chromecast, or the TV's browser). TV mode
also works in older TV browsers (Chromium 79 / LG webOS 6). Optional TV Mode: open the lobby's "TV" link on a laptop or
smart TV browser connected to the shared screen.

> **HTTPS note.** Core gameplay works over plain HTTP on a LAN. Browser features that require a secure
> context — in-app QR scanning, the Web Share sheet, clipboard copy, PWA install and offline caching —
> are only available over HTTPS (or on `localhost`). For those, put the server behind an HTTPS reverse
> proxy (e.g. Caddy) and set `TRUST_PROXY` to the proxy's hop count. Phones can always scan the lobby
> QR code with their normal camera app.

## Playback modes

FIRSTBEAT never streams music itself. Pick a mode when creating the room:

| Mode | What plays | When to use |
|---|---|---|
| **Manual** (default) | The **real song**, played by the DJ from their own music app on the shared speaker (Spotify Connect, AirPlay, Chromecast, Bluetooth…). FIRSTBEAT tells the DJ which track, where to cue it, and when to play / pause / resume / stop. | Real games with friends. |
| **Demo** | **Synthesized placeholder music** generated in the browser — never the actual recording. Choose which device plays it (the host's phone, a laptop, or the TV screen). | Trying the flow, development, automated tests. |
| **Spotify** | The real song, started by the server on the host's Spotify Connect device (Premium). | **Off by default.** Spotify's Developer Policy prohibits games and trivia quizzes — see [docs/SPOTIFY_FEASIBILITY.md](docs/SPOTIFY_FEASIBILITY.md). For private experiments it can be switched on in `.env` — see below. |

### Trying the Spotify mode (private experiments)

Spotify's Developer Policy does not allow games, so this is off by default and meant only for trying
it out yourself. You need Spotify Premium.

1. Create an app at https://developer.spotify.com/dashboard (Web API). Add the redirect URI
   `http://127.0.0.1:3001/api/spotify/callback` exactly, and copy the app's **Client ID** (no secret).
2. In `.env`: `SPOTIFY_GAMEPLAY_ENABLED=true`, `SPOTIFY_CLIENT_ID=…`,
   `SPOTIFY_REDIRECT_URI=http://127.0.0.1:3001/api/spotify/callback`. Then `pnpm build && pnpm start`.
3. Open Spotify on the device that should play (e.g. the computer connected to the speaker) and play
   something for a moment so it shows up as a Connect device.
4. In the lobby, the host taps **Connect Spotify**. On a phone this shows a one-time link: open it in a
   browser **on the computer running the server** and sign in. The lobby switches to Spotify mode.

In Spotify mode the DJ searches all of Spotify. Because Spotify only knows album dates (remasters,
compilations), the server looks up each chosen song's original release year in the public
[MusicBrainz](https://musicbrainz.org) database; if MusicBrainz is busy or doesn't know the song, the
Spotify year is used and shown as approximate (≈).

The Spotify app shows the playing song, so keep that screen away from the players.

Song suggestions and answer checking use a built-in, hand-curated catalog of song **facts** (title,
artist, original release year, tags) — no audio. In manual mode the DJ can also type in any song.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Server + web app with hot reload |
| `pnpm build` | Production builds (web → `apps/web/dist`, server → `apps/server/dist`) |
| `pnpm start` | Start the production server (serves the web app) |
| `pnpm typecheck` | TypeScript (strict) across all packages |
| `pnpm lint` | ESLint |
| `pnpm test` | Unit + integration tests (Vitest) |
| `pnpm test:e2e` | Playwright multiplayer end-to-end tests (builds and starts the app itself) |
| `pnpm check` | typecheck + lint + test + build |

Configuration lives in environment variables — see [.env.example](.env.example). Copy it to `.env`
for local overrides. Notable ones: `PORT`, `WEB_ORIGIN`, `DATABASE_URL`, `TRUST_PROXY`,
`FIRSTBEAT_FAST_TIMERS` (shortened animations for tests).

### Optional: PostgreSQL

Without `DATABASE_URL` rooms live in memory. With it, room snapshots, session token hashes and game
results are stored in PostgreSQL, and active rooms survive a server restart (they come back paused in
a "recovering" state until the host resumes).

```bash
docker compose up -d postgres
DATABASE_URL=postgres://firstbeat:firstbeat_local_only@127.0.0.1:5432/firstbeat pnpm start
```

## Repository layout

```
apps/web              Vue 3 + Pinia + Vue Router + vue-i18n PWA (all screens, TV mode, demo synth)
apps/server           Fastify REST + Socket.IO realtime server
packages/shared       Domain types, wire protocol, zod schemas, categories, settings
packages/game-engine  Pure, server-authoritative game state machine
packages/buzzer-engine, scoring-engine, answer-engine, music-intelligence
packages/music-provider (contracts), provider-mock (catalog/demo/manual), provider-spotify (gated), provider-musicbrainz (original years)
tests/e2e             Playwright multiplayer tests
docs/                 Specification, architecture, decisions, status
```

## Documentation

- [Product specification](docs/PRODUCT_SPECIFICATION.md) · [Design system](docs/DESIGN_SYSTEM.md)
- [Architecture](docs/ARCHITECTURE.md) · [Game state machine](docs/GAME_STATE_MACHINE.md)
- [Music provider architecture](docs/MUSIC_PROVIDER_ARCHITECTURE.md) · [Spotify feasibility](docs/SPOTIFY_FEASIBILITY.md)
- [Testing strategy](docs/TESTING_STRATEGY.md) · [Decisions](docs/DECISIONS.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md) · [Project status](docs/PROJECT_STATUS.md)

## Status

See [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) for what is implemented, tested and known to be
missing. Private, non-commercial hobby project.
