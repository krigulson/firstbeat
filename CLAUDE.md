# FIRSTBEAT — notes for Claude / coding agents

FIRSTBEAT is a real-time multiplayer social music guessing game ("Pick. Buzz. Win."). Read
`docs/ARCHITECTURE.md`, `docs/GAME_STATE_MACHINE.md` and `docs/PROJECT_STATUS.md` before changing code.
The approved visual reference is `design/ui-ux-concept.png`.

## Environment
- **Node 22** is required (`.nvmrc`). The default shell may have Node 20 first on PATH; prefix commands with
  `export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"` (or `nvm use 22`).
- pnpm 12 workspace + Turborepo. Install: `pnpm install`. Do not add `minimumReleaseAgeExclude` entries;
  relax a version range instead if a just-published version is blocked.
- Docker is optional (Postgres via `docker compose up -d postgres`). Without `DATABASE_URL` the server
  keeps rooms in memory.

## Commands
- `pnpm dev` — server (:3001) + web (:5173) with hot reload.
- `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm build` — all via turbo.
- Per package: `pnpm --filter @firstbeat/<name> test` (or `typecheck`).
- `pnpm test:e2e` — Playwright multiplayer tests (builds and starts the app itself).

## Hard rules
- Server-authoritative: never trust client scores, roles, timestamps or ids. Identity comes from the
  session token only. Validate every payload with the zod schemas in `packages/shared/src/schemas.ts`.
- Never put hidden track data (title, artist, year, ids, artwork, suggestions, search results, answer text)
  into `PublicRoomState`, public events, or any payload a guessing player receives before TRACK_REVEAL.
  One owner-approved exception (D-024): the answering player's own multiple-choice options
  (`answer.options`) during their attempt.
- The game engine is pure: no `Date.now()`, no `Math.random()`, no I/O. Inject `now`, `rng`, `newId`.
- No Spotify-specific code outside `packages/provider-spotify` (and the server's provider registry).
  Spotify gameplay is off by default; only `SPOTIFY_GAMEPLAY_ENABLED=true` turns it on. Never enable it
  in committed config. The owner enables it locally for private experiments (D-014); the policy still
  prohibits games (see `docs/SPOTIFY_FEASIBILITY.md`). Never describe demo audio as the real recording.
- UI strings go through vue-i18n (`apps/web/src/i18n/locales/{et,en}.json`); Estonian is the default.
  Song titles, artist names and the tagline "Pick. Buzz. Win." are never translated.
- No `v-html`. No secrets, tokens or `.env` in git. Never log tokens.
- TypeScript strict everywhere; `any` is lint-banned.
- Keep docs truthful: update `docs/PROJECT_STATUS.md` when a feature's real status changes.

## Code style
- ESM, TypeScript, 2-space indent, single quotes, no semicolons (prettier config in repo).
- Tests live in `<package>/test/*.test.ts` (vitest). Engine tests use seeded rng + explicit `now`.
- Prefer small pure functions; keep Vue components presentational and put socket/state logic in Pinia stores.
