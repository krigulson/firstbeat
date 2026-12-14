# FIRSTBEAT — Architecture Decision Log

## D-001 Node 22 LTS, TypeScript 6.0
Node 20 (machine default) is EOL and current vitest/jsdom/vue-i18n require Node ≥ 22. TypeScript is
pinned to `~6.0` because typescript-eslint supports `<6.1` and vue-tsc needs the JS-based compiler
(TypeScript 7 is the native Go port).

## D-002 Internal packages as TypeScript source
Workspace packages export `./src/index.ts`. No per-package build step; Vite, tsx and esbuild compile them.
The production server is a single esbuild bundle with npm dependencies left external.

## D-003 Pure, synchronous game engine
The engine takes `now`, `rng` and `newId` as inputs and returns effects. This makes timers testable,
makes buzz arbitration atomic on Node's single thread, and enables snapshot persistence.

## D-004 Full snapshots instead of diffs
Rooms have ≤ 16 players; every change broadcasts a complete public snapshot plus per-player private
snapshots. Simpler reconnect, no diff drift. Transient `game:event`s are hints for animation only.

## D-005 Spotify gameplay disabled; demo + manual playback modes
Spotify's Developer Policy §III.2 says "Do not create a game, including trivia quizzes", and §II.5
requires showing cover art and metadata during playback (which would reveal the answer). Personal-tier
apps are limited to 5 users with a Premium owner. FIRSTBEAT therefore:
- implements the Spotify adapter behind a capability + authorization boundary, disabled by default;
- ships `demo` playback (browser-synthesized placeholder audio, clearly labelled, never the real song)
  for development and trying the game;
- ships `manual` playback: the DJ plays the real song from any source they can legally use on the
  shared speaker; FIRSTBEAT provides cue position and play/pause prompts. No provider API is involved.
- uses a built-in curated catalog (song facts only: title, artist, original year, tags, duration) for
  suggestions and answer keys, plus DJ-entered custom tracks in manual mode.

## D-006 DJ review for ambiguous answers
"Close" fuzzy matches go to the current DJ (who knows the answer and is not competing that round). The DJ
role rotates, so nobody is a permanent moderator. Timeout → conservative rejection.

## D-007 packages/ui folded into apps/web
Single consumer; design tokens and components live in `apps/web/src/design-system`.

## D-008 Design reference file renamed
`design/a_detailed_ui_ux_concept_board_for_firstbeat_so.png` → `design/ui-ux-concept.png` to match the
path referenced by the project brief.

## D-009 Generated avatars, no photos
Avatars are an emoji on a hue gradient. No photo upload — less personal data, no moderation needed.

## D-010 Room codes: 5 characters
Matches the concept ("Q7F8K"). 31-symbol alphabet without ambiguous characters (≈28.6M codes) combined
with per-IP join rate limiting and uniform not-found errors.

## D-011 Abuse limits sized for a home server
Per-IP caps (5 open rooms, 40 sockets), a 2-minute TTL for rooms nobody connected to, a server-wide
failed-room-lookup throttle (60/min → 30 s lockout) and IPv6 /64 bucketing. Friends on a LAN each have
their own IP, so normal play is unaffected; E2E tests raise the limits via env vars. `TRUST_PROXY=true`
is rejected because it lets clients spoof their IP — use a hop count or CIDR list.

## D-012 Per-round random demo audio
The demo synth spec is generated from fresh randomness per (game, round) instead of from the track id,
so the playback device (often a guessing player) cannot fingerprint songs across rounds or rooms.

## D-013 Restart recovery is explicit
A restored engine refuses all commands and ignores timers until `RECOVER_AFTER_RESTART`; downtime is never
fast-forwarded. The interrupted round restarts at track selection in RECOVERING until the host resumes.
