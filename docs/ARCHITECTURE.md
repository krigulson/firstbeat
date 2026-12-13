# FIRSTBEAT — Architecture

## 1. Overview

```
 phones / laptops / TV (browser, Vue 3 PWA)                       server (Node 22, Fastify + Socket.IO)
┌──────────────────────────────────────────┐   HTTPS (REST)     ┌───────────────────────────────────────────────┐
│ apps/web                                  │ ── create/join ──▶ │ HTTP routes  ── RoomRegistry ── SessionStore   │
│  Pinia stores ◀─ snapshots ─┐             │                    │                 │                              │
│  Router: / /join/:code /room/:code /tv/:code   WebSocket       │  SocketGateway ─┤ per-room RoomRuntime:        │
│  Socket client (auth token) ├───────────▶ │ ◀─ state:public ── │   • RoomEngine (pure state machine)            │
│  Clock sync (clock:ping)    │             │ ◀─ state:private ─ │   • Timer (single timeout = nextDeadline())    │
│  Demo synth (WebAudio)  ◀── playback:command ───────────────── │   • PlaybackCoordinator → providers            │
└──────────────────────────────────────────┘                    │   • Catalog access (suggestions/search)        │
                                                                │ Persistence: InMemory | Postgres (snapshots)   │
                                                                └───────────────────────────────────────────────┘
```

**Server-authoritative**: clients send *intents* (buzz, submit answer, select track); the server
validates identity (session token → socket), payload (zod), permissions/phase/eligibility (engine), and
broadcasts snapshots. Clients render only from snapshots plus a server clock offset.

## 2. Packages

| Package | Responsibility | Depends on | Owner |
|---|---|---|---|
| `packages/shared` | Domain types, protocol (socket events, REST DTOs), zod schemas, categories, settings + defaults, constants, clock sync, seeded rng | zod | Lead |
| `packages/answer-engine` | Normalization, fuzzy matching, aliases, featured artists, year tolerance → verdicts | shared | Agent A1 |
| `packages/scoring-engine` | Awards, speed bonus, penalty, ranking, game statistics | shared | Agent A1 |
| `packages/buzzer-engine` | Buzz windows, eligibility, atomic first-buzz arbitration, duplicate & spam rejection | shared | Agent A2 |
| `packages/game-engine` | Room state machine (phases, rounds, DJ rotation, steal, review, pause/recovery, host migration, privacy-safe snapshots) | shared, answer, scoring, buzzer, music-intelligence | Agent A2 |
| `packages/music-intelligence` | Clip window selection (duration-aware, seeded, non-repeating), extensible markers | shared | Agent C |
| `packages/music-provider` | Provider contracts: catalog, playback (client/human/server), auth, capabilities | shared | Lead (contract) |
| `packages/provider-mock` | Built-in curated catalog (real song metadata, no audio), demo synth spec adapter, manual cue adapter, custom-track factory | shared, music-provider | Agent C |
| `packages/provider-spotify` | Spotify OAuth PKCE, catalog & Connect playback adapters — **disabled by default** (policy) | shared, music-provider | Agent C |
| `apps/server` | Fastify REST, Socket.IO gateway, sessions, room registry & runtimes, timers, rate limiting, playback coordination, persistence | all packages | Agent B |
| `apps/web` | Vue 3 + Pinia + Router + vue-i18n PWA; design system; all screens; TV mode; demo synth | shared | Agent D |
| `tests/e2e` | Playwright multi-context multiplayer tests | — | Agent E |

`packages/ui` from the initial proposal was folded into `apps/web/src/design-system` — there is a single
consumer, and a separate package would add build plumbing without benefit (see DECISIONS.md).

Internal packages are consumed as **TypeScript source** (`exports: ./src/index.ts`). Vite compiles them for
the web; `tsx` runs them in server dev; `esbuild` bundles them into `apps/server/dist` for production.

## 3. Runtime flow of a round

1. Engine enters `DJ_SELECTION` → effect `REQUEST_SUGGESTIONS` → server asks the room's `CatalogProvider`
   → `SET_SUGGESTIONS` (server-only `Track[]`; DJ sees `TrackCandidate[]` in private state).
2. DJ `dj:selectTrack { candidateId | custom }` → server resolves to a `Track` (must be from current
   suggestions, a search result issued to this DJ, or a custom entry when allowed) → `SELECT_TRACK`.
3. Engine picks a clip (`selectClipWindow`) and emits `PLAYBACK prepare` → `PlaybackCoordinator`:
   - demo: `ClientPlaybackAdapter.buildSource()` → opaque `DemoAudioSpec` → `playback:command` to the
     designated controller socket (host phone, laptop or TV).
   - manual: cue instructions (title, artists, start position) → `playback:command` to the **DJ only**.
   - spotify: `ServerPlaybackSession.prepare()` (API) — gated, see SPOTIFY_FEASIBILITY.md.
4. Controller answers `playback:report ready` → engine `COUNTDOWN` → `play` at a server timestamp →
   `LISTENING` (buzzer window open).
5. `buzz` events are arbitrated synchronously by the engine; the winner's ack is `accepted: true`, all
   others get `accepted: false` + `winnerId`. Snapshots broadcast immediately.
6. Answer → evaluation (+ optional DJ review) → award → steal or reveal → next DJ.

## 4. State distribution & privacy

- After every successful command or tick, the room runtime compares `engine.version()` and, if changed,
  emits `state:public` to the room and `state:private` to each player socket (full snapshots — rooms are
  small; this makes reconnect trivial and avoids diff bugs).
- Public/private separation is enforced **in the engine's snapshot functions**, not in the UI.
  Integration tests assert that no public payload before reveal contains the track title, artist,
  provider id or search results.
- Socket rooms: `room:<roomId>` for public broadcasts; private emits target a specific socket id.

## 5. Sessions & security

- `POST /api/rooms` / `POST /api/rooms/:code/join` / `POST /api/rooms/:code/spectate` return an opaque
  random token (256-bit, base64url). The server stores only a SHA-256 hash → `{roomId, participantId, role}`.
- Socket handshake `auth.token` is required; identity is derived from it. A second socket for the same
  participant replaces the first (`session:replaced`).
- Rate limits: HTTP join/create per IP; per-socket event token bucket; buzz-specific limit; search limit.
- Room codes: 5 chars from a 31-char unambiguous alphabet; join attempts rate-limited and failures uniform
  (`ROOM_NOT_FOUND` for unknown or closed) to resist enumeration.
- All text from users is sanitized (control/bidi chars removed) and rendered with Vue text interpolation
  only (`v-html` is lint-banned).
- Helmet security headers; CORS restricted to the configured web origin; tokens never logged.

## 6. Time

Server time is the authority. Snapshots carry `serverNow`; clients additionally sample `clock:ping` and
render countdowns from server deadlines. The engine never reads the clock: `now` is passed in.
One timer per room is scheduled at `engine.nextDeadline()`.

## 7. Persistence

`RoomRepository` interface with two implementations:
- `InMemoryRoomRepository` (default; dev and tests).
- `PostgresRoomRepository` (when `DATABASE_URL` is set): stores engine snapshots (JSONB) after each
  phase change, session token hashes, and finished game results. On boot, active rooms are restored and
  sent `RECOVER_AFTER_RESTART`.

## 8. Playback modes

See MUSIC_PROVIDER_ARCHITECTURE.md. Summary: `demo` (synthesized, never presented as the real recording),
`manual` (the DJ plays the real song from their own source), `spotify` (implemented behind a gate,
disabled because Spotify's Developer Policy prohibits games — see SPOTIFY_FEASIBILITY.md).
