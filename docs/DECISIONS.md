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

## D-014 Spotify switched on locally for private experiments (owner decision, 2026-12-14)
The project owner asked to switch Spotify on to experiment with it, knowing that Spotify's Developer
Policy prohibits games (see SPOTIFY_FEASIBILITY.md). The gate itself is unchanged: Spotify is off by
default and only `SPOTIFY_GAMEPLAY_ENABLED=true` in a local, uncommitted `.env` turns it on. To make
that usable on a home network:
- **Connect link.** Spotify accepts plain-http redirect URIs only on a loopback IP, so a phone on the
  LAN cannot finish the sign-in. The host's phone asks for a one-time link (`POST /api/spotify/link`,
  host only; 8 characters from the room-code alphabet, single use, 10 minutes, one per room, failed
  lookups throttled server-wide) and the host opens it on the server computer
  (`GET /api/spotify/start/:code`). That browser then runs the normal PKCE flow with its own state
  cookie. A browser already on the redirect URI's origin navigates there directly. The flow ends on
  the web page `/spotify/:result`.
- **Built-in songs on Spotify.** The playback provider finds the same recording on Spotify by
  searching for title + artist and accepts a result only when the title (without version suffixes)
  and one artist match; otherwise the round reports `unsupported_track`. The clip is moved earlier
  if it would run past the end of the actual recording. Questions and the answer key still come from
  the curated catalog, so years stay correct.
- DJs may type a custom song in Spotify mode too.

## D-015 Spotify mode searches Spotify; original years from MusicBrainz (owner decision, 2026-12-14)
The owner does not want the DJ limited to the built-in catalog in Spotify mode. Switching a room to
Spotify playback now also switches its catalog to Spotify: DJ search covers all of Spotify (10 results
per search, Personal-tier limit; no decade filter, because Spotify only knows album dates).
Spotify's album date is often a remaster or compilation, so when a DJ locks in a Spotify track the
server asks **MusicBrainz** (public metadata database, CC0 core data, no account) for the recording's
first release: recordings by title + artist (100 per page) and, when there are more, the song's own
single; strict title + artist match, earliest year wins (`yearSource: 'reference_database'`). The
selection waits at most 6 s; if MusicBrainz is busy (it often answers 503) or finds nothing, the Spotify
year stays, marked approximate ("≈"). Requests carry only title + artist, at most one per second, with
the User-Agent `FIRSTBEAT/0.1 ( private hobby project )` (`MUSICBRAINZ_USER_AGENT`;
`MUSICBRAINZ_ENABLED=false` turns it off). Manual and demo modes keep the built-in catalog: without
Spotify there is nothing to search.
Spotify suggestions stay basic (random popular tracks; decades via `year:`); categories other than
"Vaba valik" and decades give no suggestions in Spotify mode — the DJ searches.

## D-016 Easier Spotify sign-in and TV setup (2026-12-14)
- **Spotify sign-in popup.** `/api/spotify/status` and `/link` tell the browser whether it runs on the
  server computer (`sameDevice`: the request comes from loopback or one of the server's own addresses).
  There, "Connect Spotify" opens the sign-in in a popup (opened synchronously in the click, then sent to
  the one-time link). The result page closes a popup itself; the lobby re-checks on focus and polls, so
  it shows "connected" right away. Other devices still get the address to open on the server computer,
  now short: `127.0.0.1:3001/api/sp/CODE`. It must stay under `/api/`: the PWA service worker answers
  every other navigation with the app shell (a first version at `/sp/` opened FIRSTBEAT instead of Spotify).
- **LAN address for links.** `GET /api/server-info` lists the server's home-network origins (or
  PUBLIC_URL). When the host's browser uses localhost/127.0.0.1, join links, QR codes and the TV
  address use the LAN origin instead, so friends can still join.
- **TV.** A web page cannot start AirPlay or Chromecast itself (Safari's AirPlay picker only exists for
  `<video>`, and casting a page needs a registered receiver app or HTTPS). The lobby therefore explains
  the system features that can: macOS Screen Mirroring with "Use As Separate Display" (never mirror the
  host's own screen — it shows the DJ view), Chrome's "Cast…", or the TV's browser with the short
  `IP:port/tv` address + room code. TV mode got a fullscreen button and can be opened as a window.

## D-017 Smart-TV browsers and one-click "Show on TV" for LG webOS (2026-12-14)
- **Old TV browsers.** LG webOS 6 (2021, the owner's 55UP75003LF) runs Chromium 79; the previous
  build (`target: es2022`) rendered a blank page there. The web build now targets
  `chrome79, safari14, firefox78, edge88` (syntax lowered), `src/lib/polyfills.ts` adds the few newer
  APIs in use (`Array#at`, `structuredClone`, `Object.hasOwn`, …), every `dvh` has a `vh` fallback, and
  `src/lib/flex-gap-shim.ts` emulates flexbox `gap` with margins where it is unsupported (Chromium < 84;
  feature-tested, never runs in modern browsers). Verified with real Chromium 79.0.3945.130 (Debian
  buster arm64 in a container) driven over the DevTools protocol: TV mode renders lobby, track
  selection, listening, answering, reveal and round end without script errors.
- **Show on TV (LG).** The server finds LG webOS TVs by SSDP and opens TV mode in the TV's browser via
  the TV's local remote-control API (SSAP over `wss://tv:3001`, fallback `ws://tv:3000`;
  `ssap://system.launcher/open`). The first time the TV asks to allow the connection; the client key
  and the TV certificate fingerprint (trust on first use) are stored in `~/.firstbeat/tvs.json`
  (mode 0600, outside the repo; `FIRSTBEAT_DATA_DIR`), so later games are one click. Host only; only
  private LAN addresses are contacted; a manual IP can be added. The registration manifest is the one
  Home Assistant's aiowebostv uses (Apache-2.0). `TV_CONTROL_ENABLED=false` switches it off (off in tests).
  Tested end to end against a fake webOS TV (prompt → allow → open URL; second time without prompt);
  **not yet with the real TV**.

## D-018 Lite effects on TVs (2026-12-14)
The owner noticed TV mode lagging behind the game on the LG 55UP75. Measured in Chromium 79: the app
itself is fast (buzz → TV socket frame 4 ms → screen 7 ms; WebSocket transport). With the browser
limited to a quarter CPU core (a stand-in for a weak TV SoC), full effects dropped to 5 fps while
listening and a buzz took 288 ms to appear (the socket message itself waited 89 ms); the cost is the
rotating blurred and masked visualizer sweep, the masked 64-bar equalizer and backdrop blurs, which are
re-composited every frame. "Lite" effects (`lib/effects.ts`, class `fb-lite`) switch those off — no
blur, backdrop blur, masks or endless animations; layout and information unchanged — giving 46 fps and
101 ms under the same limit. Lite is automatic for smart-TV user agents and engines older than Chrome
90; `?effects=lite|full` or the TV-mode corner button overrides it (remembered per browser).

## D-019 Host picks the Spotify Connect device (2026-12-14)
The lobby's Spotify card lists the connected account's Spotify Connect devices
(`GET /api/spotify/devices`, host only) and lets the host pick where the room plays
(`POST /api/spotify/device`, `null` = automatic). The pick is kept per room in server memory and wins
over `SPOTIFY_DEVICE_NAME` and the active device; restricted devices (Spotify refuses remote commands)
are shown but cannot be picked. A pick is binding: if that device disappears, playback stops with
`picked_device_missing` (the host can switch to automatic from the pause screen) instead of silently
playing elsewhere — the owner picked the LG TV's Spotify app, the TV put that app to sleep when "Show
on TV" opened the browser (webOS keeps one app in front), and the music started on the computer.
Caveat for TVs: playing on a TV's own Spotify app usually brings that app to the front with the
song's title and cover — the TV then no longer shows TV mode and the answer is spoiled. For a
soundbar, prefer a soundbar with Spotify Connect, or the computer's Spotify with its sound output set
to the soundbar (Bluetooth).

## D-020 Auto DJ (owner request, 2026-12-15)
With two or three players, one of them always sat out as DJ. Setting `djMode: 'players' | 'auto'`
(default `players`). In Auto DJ mode every round's `djId` is the sentinel `AUTO_DJ_ID` ('auto-dj'), which
is no player: nobody is excluded from buzzing, nobody gets the DJ view, there is no DJ announcement
(LOBBY / ROUND_COMPLETE / GAME_COMPLETE → TRACK_SELECTION directly) and close answers are decided
automatically (no DJ to review). The round asks the server for a song right away through the existing
REQUEST_AUTO_TRACK path; only the server's reply may act as the virtual DJ. Songs come from the curated
built-in catalog so every category works (Estonian, decades, genres) and the "year" answer is verified;
in Spotify mode the server checks up to 8 candidates for Spotify availability first (shared resolve
cache with playback), so a round never stalls on a missing song. Auto DJ needs playback no player
operates (demo or Spotify) — never manual, where the person playing the song would know the answer
(settings validation `AUTO_DJ_NEEDS_AUTOMATIC_PLAYBACK`; the UI switches it off when manual is chosen).

## D-021 Estonian wording review (2026-12-15)
Owner review of the Estonian UI: "Liiderbord" → "Edetabel"; anglicisms replaced ("host" → "mängujuht",
"Artist" → "Esitaja", "lobby" → "ootesaal", "varastamine" → "ülevõtmine"); number forms fixed with
vue-i18n plural forms ("+1 punkt!", "1 voor") and "koha võrra" for rank changes; Estonian quotes „…“
everywhere; several clumsy phrasings rewritten. A unit test guards the main points.

## D-022 One Spotify account per server, set up before the room; Spotify-first categories (2026-12-15)
Owner feedback: connecting Spotify per room (lost on leaving a room) and only after creating the room
was illogical, and categories/Auto DJ leaned on the curated catalog.
- **Account, not room.** All rooms use one session key (`account`). Tokens are kept in
  `~/.firstbeat/spotify.json` (mode 0600, directory 0700, `FIRSTBEAT_DATA_DIR`; memory only in tests),
  so the connection survives leaving rooms and server restarts. Closing a room no longer forgets the
  tokens. The host's device pick is account-wide while the server runs. Disconnect: a room's host, or
  anyone on the server computer itself.
- **Setup before the room.** `/api/spotify/status` and `/api/spotify/link` work without a room session
  (create screen); creating a Spotify room (also Auto DJ) is allowed once the account is connected. The
  create screen orders: music source → Spotify connection → Auto DJ → categories → the rest.
- **Categories on Spotify.** Spotify suggestions and Auto DJ search Spotify with the categories: decades
  via `year:` (album date), genres/region/themes via Spotify's artist genre tags (`genre:estonian-pop`,
  … several spellings tried, since multi-word genre filters are unreliable on Spotify; each query and its
  hit count is logged). Auto DJ checks the original year in MusicBrainz (a decade room skips a song first
  released in another decade; an unconfirmed year is not asked that round). Only if Spotify finds
  nothing does the curated catalog step in (songs Spotify can play).
- **Clip start.** Some Connect devices ignore `position_ms`; if the confirmed position is more than 3 s
  off the clip, FIRSTBEAT seeks there (`PUT /me/player/seek`) and confirms again.

## D-023 Own Spotify playlists as song source; quick sub-categories (owner request, 2026-12-15)
- **Playlists.** Setting `songSource: 'categories' | 'playlists'` (playlists need Spotify playback).
  The host picks up to 5 of the account's OWN playlists (new scopes `playlist-read-private`,
  `playlist-read-collaborative`; an older connection is asked to reconnect once). Spotify's Personal
  tier returns the songs only of playlists the user owns or collaborates on, metadata only for others
  (incl. Spotify's editorial ones) — those are listed with "copy the songs into your own playlist".
  We deliberately do NOT discover other playlists' songs by playing them and reading the player state:
  that would bypass Spotify's restriction. The chosen playlist ids stay on the server (RoomRuntime,
  host-only `GET/POST /api/spotify/room-playlists`), never in the public state, because they reveal the
  song pool. Suggestions and Auto DJ draw from the playlists (songs cached 5 min, max 500 per playlist;
  Auto DJ still checks the original year in MusicBrainz); categories are not applied then.
- **Quick sub-categories.** Under "Eesti muusika": Eesti 80ndad/90ndad/2000ndad/pop/rokk/hiphop/
  jõululood/Eurovisioon — combinations of existing categories. Estonian Christmas and Eurovision are
  searched with Estonian words ("jõulud", "eesti laul") rather than genre tags.

## D-024 Playtest with friends: smoother clips, live timing, typo votes (owner, 2026-12-18)
Feedback from the first evening with friends, agreed with the owner item by item (stage 1 of 3).
- **No audible jump at the clip start.** The desktop Spotify app ignores `position_ms` and started the
  song from 0:00 before our seek. During PREPARING_PLAYBACK the server now cues the clip silently:
  device volume 0 → play at the clip start → seek if needed → pause → volume restored (always, also on
  failure). The synchronized start then only resumes (`PUT /me/player/play` without a body). A clip
  paused by a buzz also resumes from where it stopped. Devices without volume control keep the old
  play-then-seek path.
- **Timing during the game.** The host menu has "Ajastus": clip length, answer time, DJ selection time,
  rounds. Host-only `room:updateLiveSettings` (own strict schema: only these four fields) →
  `UPDATE_LIVE_SETTINGS`; values apply from the next use, never to a running timer.
- **Friendlier typo matching.** Allowed typos now depend on the longer compact length: 1 from 5
  characters (`Quen` → Queen, `Adel` → Adele), 2 from 10, 3 from 16 (was 7 / 14 / 20). Strings of ≤ 3
  characters still need an exact match. A featured artist or one member of a combined credit alone
  stays `close` (→ DJ or vote), so "Jay-Z" for *Umbrella* is not accepted silently.
- **Players vote on near misses and disputes — at the reveal.** Before the reveal a vote would show the
  answer to players who can still steal it, so votes wait for TRACK_REVEAL. A near miss nobody reviewed
  (Auto DJ, automatic validation, the DJ timed out or left) is voted on and accepted unless more players
  vote no — the owner chose "majority; a tie = right". The answering player may dispute an answer the
  game judged wrong, once per criterion; a dispute needs more yes than no, so silence does not turn a
  wrong answer right. The DJ's own review decision stays final. An accepted vote re-scores the attempt
  (a criterion stolen meanwhile stays with the stealer; both keep the points).

### Stage 2 (atmosphere)
- **The song plays on after the reveal.** Instead of stopping at TRACK_REVEAL the engine sends
  `play_on`: Spotify resumes the paused song (or leaves a running one alone), the demo synth keeps
  going, a manual DJ sees "LASE MÄNGIDA". When the next round starts or the game ends, a `stop` with
  `fadeOut` ends it: Spotify lowers the volume in 5 steps over ~2 s, pauses and restores the volume
  (always, also when superseded); the demo synth ramps down. `playOn` is optional for server
  providers; without it the song stops at the reveal as before.
- **Emoji reactions.** Players tap 😊 in the game header and spam one of eight fixed emoji
  (`REACTION_EMOJIS`); they float up on every phone and on the TV (with the sender's name there).
  They are ephemeral — not engine state, never stored — and carry no free text, so nothing can leak.
  Server: `reaction:send` (players only, strict schema, 6 per 2 s per connection) → `room:reaction` to
  the room. At most 24 fly at once; reduced motion fades them in place.
- **Sound effects.** Synthesized with Web Audio (no audio files, nothing to license): countdown ticks
  and "go", buzz, right / wrong answer, steal, reveal whoosh, song locked, new DJ, vote result, final
  fanfare. On by default on the TV screen, off on phones (one device is enough; the menu has "Heliefektid
  selles telefonis" for rooms without a TV); remembered per device kind. Browsers need a gesture before
  audio: the first tap/click unlocks it, and the TV corner shows "Luba heliefektid" until then.
- **Background music.** The TV screen plays license-free music between songs (lobby, DJ selection,
  preparing the song, final results), fades it out at the countdown and continues the same track
  later. Corner button: quiet / medium (default) / loud / off; phones have it off by default (menu
  toggle). For now two CC0 tracks by Mesostic from Wikimedia Commons (the owner found the first
  candidates too electronic and will swap them later — see `apps/web/public/music/CREDITS.md`; the
  list lives in `src/lib/background-music.ts`). Files are 128 kbps MP3 (loudness-normalised), not in
  the PWA precache, served with range requests.

### Stage 3
- **"Did you know?" at the reveal.** After lock-in the server asks Wikipedia (new package
  `@firstbeat/provider-wikipedia`, REST page summaries, Estonian first, then English) for the song's
  page — it must name the artist — else the artist's page (must read like a musician's page), and keeps
  one or two sentences. Sent: only title + artist. The engine stores it via `SET_TRACK_FACT` and shows
  it only in `RevealInfo.fact` (hidden before the reveal). Without a page the client writes a sentence
  from the year ("See lugu ilmus 1975 — 51 aastat tagasi"). `FACTS_ENABLED` (off in tests and E2E).
  Live-checked: Mere lapsed, Bohemian Rhapsody, Kaelakee hääl (et), Rocket Man (en). The TV reveal
  is now two columns (song + fact | votes, points, next DJ).
- **Multiple-choice answers.** After lock-in the server builds six options per text criterion
  (`apps/server/src/rooms/answer-options.ts`): wrong titles first from the same artist's other songs,
  then from songs of the room's categories / playlists (built-in catalog as filler); wrong artists from
  the same pool. Every wrong option is checked with the answer engine (never right or close, never
  near another option); version info is stripped so the right one does not stand out; fewer than three
  wrong options → none (players type). The engine stores them (`SET_ANSWER_OPTIONS`) and sends them
  only in the answering player's own `answer.options` — the one deliberate exception to "no hidden
  track data before the reveal": that player sees the right answer among five others while it is
  their turn. The owner chose the SAME points as typing, so typing vs choosing is a per-device
  preference ("⌨️ Trüki / 👆 Vali variantidest", remembered). The year gets a −10/−1/+1/+10 stepper
  starting in the middle of the room's decade (public info) or 2000.
- **"Ütle valjusti" (answer style `aloud`).** Room setting "Vastamisviis: Trüki / Ütle valjusti". The
  buzzing player says the answer in the room and taps "Valmis" (or the time runs out); the game
  cannot judge speech, so every offered criterion goes to an `'aloud'` vote at the reveal, which follows
  at once — the others heard the answer, so there is no steal (one answer per round). Owner's rule:
  a criterion counts only when more players vote yes than no (silence = wrong); no penalty until then.
  The vote re-scores like the others (points, speed bonus); the DJ votes too.
- **"Minu järjekord" (DJ queue).** Each player can search and keep up to five songs for their next DJ
  turn (menu, or the button on the "DJ is choosing" screen). Server-side only (RoomRuntime per player,
  never in public state); a player can add only songs from their own latest queue search. Search is
  locked while a clip plays or someone answers (COUNTDOWN … STEAL), so nobody looks up what they hear.
  On their DJ turn the queue is shown above the suggestions; a picked queued song leaves the queue; a
  song someone else played meanwhile is marked "mängitud" and can't be picked. Not with Auto DJ.
- **Livelier TV.** Streaks: the engine counts rounds in a row with points per player
  (`PublicPlayer.streak`, updated when a round completes, after the votes; the DJ's own round keeps
  it; reset with the scores) and emits `streak` from 3 — a toast "🔥 Mari: 3 vooru järjest!" and a
  sound; leaderboards show 🔥N from 2. The TV opens each round with a big animated "VOOR N" and flashes
  ⚡ when someone buzzes (shorter in lite mode, off with reduced motion). Together with the facts,
  votes, reactions, sounds and background music.
- **The game's songs, and a Spotify playlist of them.** The engine keeps the revealed songs of a game
  (`GameResults.songs`, public only after the game) and the final results list them for everyone.
  The host can press "Salvesta Spotify playlistiks": the server (which remembered each revealed round's
  Track) creates a PRIVATE playlist "FIRSTBEAT – <room> – <date>" on the connected account, finding
  built-in songs on Spotify by strict title + artist match and skipping songs Spotify doesn't have
  (`POST /me/playlists`, falling back to `/users/{id}/playlists`; items via `/items`, falling back to
  `/tracks`). New scope `playlist-modify-private`: an older connection gets "connect Spotify once
  more". Host-only `POST /api/spotify/game-playlist`, only in GAME_COMPLETE.
