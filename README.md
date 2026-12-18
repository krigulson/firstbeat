<div align="center">

<img src="docs/readme/banner.svg" alt="FIRSTBEAT — Pick. Buzz. Win. The social music guessing game" width="100%">

<h3>The music quiz for game nights: everyone's phone is a buzzer, the TV is the stage,<br>and the fastest ear wins.</h3>

<p>
<img alt="Node.js 22" src="https://img.shields.io/badge/Node.js-22-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white&labelColor=1B1530">
<img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white&labelColor=1B1530">
<img alt="Vue 3" src="https://img.shields.io/badge/Vue-3-4FC08D?style=flat-square&logo=vuedotjs&logoColor=white&labelColor=1B1530">
<img alt="Fastify" src="https://img.shields.io/badge/Fastify-server-FFFFFF?style=flat-square&logo=fastify&logoColor=white&labelColor=1B1530">
<img alt="Socket.IO" src="https://img.shields.io/badge/Socket.IO-realtime-FFFFFF?style=flat-square&logo=socketdotio&logoColor=white&labelColor=1B1530">
<img alt="PWA" src="https://img.shields.io/badge/PWA-installable-A855F7?style=flat-square&logo=pwa&logoColor=white&labelColor=1B1530">
<br>
<img alt="1000+ tests passing" src="https://img.shields.io/badge/tests-1000%2B_passing-22C55E?style=flat-square&logo=vitest&logoColor=white&labelColor=1B1530">
<img alt="Playwright E2E" src="https://img.shields.io/badge/E2E-Playwright-2EAD33?style=flat-square&logo=playwright&logoColor=white&labelColor=1B1530">
<img alt="Estonian and English" src="https://img.shields.io/badge/languages-ET_%C2%B7_EN-FF4FDB?style=flat-square&labelColor=1B1530">
<img alt="No accounts" src="https://img.shields.io/badge/accounts-none_needed-FFB020?style=flat-square&labelColor=1B1530">
</p>

<p>
<a href="#-how-a-round-works"><b>How it plays</b></a> ·
<a href="#-features"><b>Features</b></a> ·
<a href="#-quick-start"><b>Quick start</b></a> ·
<a href="#-game-night-at-home"><b>Game night setup</b></a> ·
<a href="#-under-the-hood"><b>Under the hood</b></a> ·
<a href="#-documentation"><b>Docs</b></a>
</p>

<img src="docs/readme/hero.png" alt="FIRSTBEAT on a TV with two phones: one shows the big pink buzzer, the other +15 points" width="100%">

</div>

<br>

## ✨ What is FIRSTBEAT?

Friends gather around **one shared speaker**. Everyone opens a link on their phone, picks an emoji
avatar, and they're in: no app store, no account, no sign-up. Each round, one player is the **DJ** and
secretly picks a song. A short clip plays, and everyone else races to **hit the buzzer** and name the
**title**, **artist** and **year**. The round's winner becomes the next DJ. The host plays too.

<table>
<tr>
<td align="center" width="33%"><h3>🎧 Pick</h3>Choose a song to stump your friends: from suggestions, a search, or typed in by hand.</td>
<td align="center" width="33%"><h3>⚡ Buzz</h3>Recognise it first. The server decides who was first, and a phone cannot fake it.</td>
<td align="center" width="33%"><h3>🏆 Win</h3>Collect points for title, artist and year, steal what others missed, and take over the DJ booth.</td>
</tr>
</table>

> [!NOTE]
> FIRSTBEAT never hosts or streams the songs you guess. The real song plays from a music app the DJ
> already uses. In demo mode it is replaced by synthesized placeholder music that is clearly labelled as such.
> See [Where the music comes from](#-where-the-music-comes-from).

## 🎮 How a round works

<table>
<tr>
<td width="300" valign="top">
<img src="docs/readme/gameplay.gif" alt="Animated walkthrough of one round on a phone: DJ announce, song pick, countdown, buzzer, answer, points, reveal, leaderboard, podium" width="300">
</td>
<td valign="top">

**1. 🎧 The DJ picks.** This round's DJ gets song suggestions that match the room's categories, and can
also search or type in any song. Only the DJ sees the choice until the reveal.

**2. ⏱ 3 · 2 · 1.** A countdown runs in sync on every phone and on the TV, timed against the server's
clock.

**3. 🎵 The clip plays** on the shared speaker, from a random spot in the song (on by default).

**4. ⚡ Buzz!** The first press to reach the server wins, the clip pauses, and the whole room sees who
it was.

**5. ✍️ Name it.** Title, artist, year: answer what you know. Type it, pick from six options, or say it
out loud. Small typos are forgiven, and close calls go to the DJ or to a player vote.

**6. 🦹 Steal.** Any points still open go back on the buzzer for everyone else.

**7. 🎉 Reveal.** The song plays on, a *"Did you know?"* fact appears, points fly, and the round's
winner becomes the next DJ.

Rounds continue until the podium, confetti and highlights: fastest correct answer, most correct,
longest streak and best accuracy. Then **Play again**.

</td>
</tr>
</table>

<div align="center">
<img src="docs/readme/round-steps.png" alt="Six phone screens: join, lobby, DJ picks a song, buzzer, answer form, reveal" width="88%">
</div>

## 🚀 Features

<table>
<tr>
<td valign="top" width="50%">

### 🎲 Gameplay
- **Everyone plays.** The host is a normal player, and the DJ role rotates every round.
- **4 DJ rotation rules:** Winner Takes DJ, First Correct, Round Robin, Random.
- **Scoring:** 10 / 5 / 5 points for title / artist / year by default, each adjustable or switched
  off. Optional speed bonus, wrong-answer penalty and year tolerance (±0–5).
- **Three ways to answer:** type it, pick from six options per title and artist (plus a year stepper)
  for the same points, or switch the room to *say it out loud*, where the others vote at the reveal.
- **Stealing:** unanswered parts reopen the buzzer for the others.
- **Fair answer checking:** accents, "The …", featured artists, aliases and typos are handled
  (1 typo allowed from 5 letters, 2 from 10, 3 from 16).
- **DJ review & player votes:** the DJ judges near misses; when nobody does, the room votes at the
  reveal. You can also dispute a "wrong" verdict once.
- **Auto DJ:** the game picks the songs itself, so everyone can guess every round (demo or Spotify mode).
- **17 categories** that can be combined, such as *Estonian + 1990s*: decades, genres, Eurovision,
  Christmas, movie soundtracks…
- **646 curated songs** built in (36 of them Estonian). These are song facts only, with no audio.
- **Live timing:** the host can change clip length, answer time, DJ time and the number of rounds
  mid-game.

</td>
<td valign="top" width="50%">

### 🎉 Party atmosphere
- **TV mode** with leaderboard, QR join screen, visualizer, reveal and podium. It never shows the
  answer before the reveal.
- **Emoji reactions** that players spam from the header. They float across every phone and the TV.
- **Sound effects** synthesized live with Web Audio: ticks, buzz, right/wrong, fanfare.
- **Background music** on the TV between songs, which fades out for the clip.
- **The song keeps playing** through the reveal and fades out when the next round starts.
- **"Did you know?"** facts from Wikipedia at the reveal.
- Confetti, podium, score count-ups. All motion respects *reduced motion*.

### 📱 Made for phones
- **Join in seconds** by QR code, link or a 5-character room code. Up to 16 players per room.
- **Sticky sessions:** reload or close the tab, come back, and you're in your seat with your points.
- **Host migration** if the host's phone dies.
- **Installable PWA**, one-handed layout, 44 px touch targets.
- **Estonian (default) and English.**

</td>
</tr>
</table>

## 📺 The big screen

Open **TV mode** on any screen the room can see. It joins as a spectator, so it never counts as a
player.

<div align="center">
<img src="docs/readme/tv-mode.png" alt="TV mode: lobby with QR code, someone answering, reveal with a fun fact and a vote, final podium with confetti" width="100%">
</div>

- **One-click "Show on TV"** for LG webOS TVs on the same network: the TV opens TV mode by itself.
- **Works on old TV browsers** (verified on Chromium 79 / webOS 6). A *lite effects* mode switches on
  automatically there; in a CPU-limited test, the listening screen went from 5 to 46 fps.
- Or use **AirPlay, Chromecast, HDMI** or the TV's own browser. The lobby explains every option.

## ⚡ Quick start

**You need:** [Node.js 22](https://nodejs.org) (see `.nvmrc`) and **pnpm 12** (`corepack enable`).
Docker is optional and only needed for PostgreSQL.

```bash
git clone git@github.com:krigulson/firstbeat.git
cd firstbeat
nvm use 22          # or put Node 22 first on your PATH
pnpm install
pnpm dev            # game server on :3001 + web app on :5173, both with hot reload
```

Open **http://localhost:5173**, create a room, and open the join link in a second browser profile to
add a player.

> [!TIP]
> A game needs at least two players. On your own, create the room in **Demo** mode and join from a
> private window: you can play through a full round alone.

## 🏠 Game night at home

```bash
pnpm build
pnpm start          # production server on :3001, also serves the web app
```

1. **Friends join over Wi-Fi.** They scan the lobby's QR code or open `http://<your-computer's-LAN-IP>:3001`.
   Join links and QR codes always use the LAN address, even if you opened the game as `localhost`.
2. **Put TV mode on the big screen** using one of the options [above](#-the-big-screen).
3. **Connect the speaker** to whatever plays the music.

```mermaid
flowchart LR
  Mac["💻 Host computer<br/>FIRSTBEAT server + music app"]
  TV["📺 TV<br/>TV mode, fullscreen"]
  SB["🔊 Speaker / soundbar"]
  Ph["📱 Phones<br/>same Wi-Fi"]
  Ph -->|"http://LAN-IP:3001"| Mac
  Mac -->|"AirPlay · HDMI · Chromecast"| TV
  TV --> SB
```

> [!TIP]
> **A tested living-room setup:** a Mac runs the server and Spotify, and uses *AirPlay → Use As Separate
> Display* to the TV. The TV-mode window runs fullscreen on the TV, and sound goes TV → soundbar.
> Phones, TV and music stay in sync.

> [!IMPORTANT]
> Gameplay works over plain HTTP on a home network. Some browser features need a secure context,
> though: in-app QR scanning, the share sheet, clipboard copy, PWA install and offline caching. For
> those, put the server behind an HTTPS reverse proxy (e.g. Caddy) and set `TRUST_PROXY`. Phones can
> always scan the lobby QR code with their normal camera app.

## 🎵 Where the music comes from

You pick a playback mode when you create the room:

| Mode | What plays | Best for |
|---|---|---|
| **🎚 Manual** (default) | **The real song**, played by the DJ from their own music app on the shared speaker (Spotify Connect, AirPlay, Chromecast, Bluetooth…). FIRSTBEAT tells the DJ which track to play, where to cue it, and when to play, pause, resume and stop. | Real games with friends |
| **🎹 Demo** | **Synthesized placeholder music** generated in the browser, new for every round. It is *never* the actual recording. Choose which device plays it: host phone, laptop or TV. | Trying it out, development, tests |
| **🟢 Spotify** | The real song, started by the server on a Spotify Connect device (Premium). Supports search, your own playlists, and original release years from MusicBrainz. | Private experiments only, **off by default** |

> [!WARNING]
> Spotify's Developer Policy does not allow games or trivia quizzes, so Spotify gameplay is
> **disabled by default** and must never be switched on in committed config. See
> [docs/SPOTIFY_FEASIBILITY.md](docs/SPOTIFY_FEASIBILITY.md).

<details>
<summary><b>Trying Spotify mode locally (private experiments)</b></summary>

<br>

You need Spotify Premium.

1. Create an app at <https://developer.spotify.com/dashboard> (Web API). Add exactly this redirect URI:
   `http://127.0.0.1:3001/api/spotify/callback`. Copy the app's **Client ID** (PKCE, so no secret is needed).
2. In `.env`, set:
   ```ini
   SPOTIFY_GAMEPLAY_ENABLED=true
   SPOTIFY_CLIENT_ID=<your client id>
   SPOTIFY_REDIRECT_URI=http://127.0.0.1:3001/api/spotify/callback
   ```
   Then run `pnpm build && pnpm start`.
3. Open Spotify on the device that should play (e.g. the computer connected to the speaker) and play
   something for a moment so it shows up as a Connect device.
4. Connect Spotify on the *create room* screen. The connection belongs to the server, so it carries over
   to every room. On a phone you get a one-time link: open it **on the computer running the server** and
   sign in.

Spotify only knows album dates, which are often remasters or compilations. So the server looks up
each song's **original** release year on [MusicBrainz](https://musicbrainz.org). If MusicBrainz is busy
or doesn't know the song, the Spotify year is used and shown as approximate (≈). The Spotify app shows
the playing song, so keep that screen away from the players.

</details>

## 🎯 Game settings

| Setting | Default | Range |
|---|---|---|
| Rounds | 20 | 1–50 |
| Clip length | 10 s | 5–30 s |
| DJ selection time | 30 s | 10–120 s |
| Answer time | 15 s | 5–60 s |
| Points: title / artist / year | 10 / 5 / 5 | 1–50 each, each can be switched off |
| Stealing | on | |
| Re-buzz after a wrong answer | off | |
| Wrong-answer penalty | off | 0–20 |
| Speed bonus | off | up to 20 |
| DJ rotation | Winner Takes DJ | Winner Takes DJ · First Correct · Round Robin · Random |
| Answer style | Type (or pick from options) | Type · Say it out loud |
| Answer validation | DJ reviews close answers | Automatic · DJ review |
| Year tolerance | ±0 | ±0–5 |
| Random clip start | on | |
| Categories | Free choice | 17 categories, up to 4 combined |

Clip length, answer time, DJ time and rounds can also be changed **during** a game from the host menu.

## 🧠 Under the hood

FIRSTBEAT is a **server-authoritative** realtime game. Phones send *intents* (buzz, answer, pick a
song). The server checks identity (session token), payload (zod schemas), phase and permissions, runs
the command through a **pure state machine**, and sends every client a fresh snapshot.

```mermaid
flowchart LR
  subgraph Clients["📱 Browsers · Vue 3 PWA"]
    P["Phones<br/>players + DJ"]
    T["TV / laptop<br/>spectator screen"]
  end
  subgraph Server["🖥 Node 22 · Fastify + Socket.IO"]
    G["Socket gateway<br/>session token · zod · rate limits"]
    R["Room runtime<br/>one timer per room"]
    E["Game engine<br/>pure state machine"]
    PB["Playback coordinator"]
    DB[("Memory or<br/>PostgreSQL snapshots")]
  end
  subgraph Ext["🎵 Music & facts"]
    C["Built-in catalog<br/>646 songs, no audio"]
    S["Spotify Connect<br/>gated, off by default"]
    MB["MusicBrainz<br/>original years"]
    W["Wikipedia<br/>did-you-know facts"]
  end
  P -->|"intents"| G
  T -->|"spectate"| G
  G --> R --> E
  R --> PB
  R --> DB
  R --> C
  PB --> S
  R --> MB
  R --> W
  G -.->|"public + private state"| P
  G -.->|"public state"| T
```

<details>
<summary><b>🔁 The game state machine</b></summary>

<br>

Every phase change is checked against a transition table. A seeded fuzzer throws random command
sequences at the engine to check that it never makes an illegal move. The full spec is in
[docs/GAME_STATE_MACHINE.md](docs/GAME_STATE_MACHINE.md).

```mermaid
stateDiagram-v2
  [*] --> LOBBY
  LOBBY --> DJ_SELECTION: host starts
  DJ_SELECTION --> TRACK_SELECTION
  TRACK_SELECTION --> PREPARING_PLAYBACK: DJ locks in a song
  PREPARING_PLAYBACK --> COUNTDOWN: device ready
  COUNTDOWN --> LISTENING
  LISTENING --> BUZZ_LOCKED: first buzz
  LISTENING --> TRACK_REVEAL: nobody buzzed
  BUZZ_LOCKED --> ANSWERING
  ANSWERING --> ANSWER_VALIDATION
  ANSWER_VALIDATION --> STEAL: points left
  ANSWER_VALIDATION --> TRACK_REVEAL: all solved
  STEAL --> BUZZ_LOCKED: someone buzzes
  STEAL --> TRACK_REVEAL: time up
  TRACK_REVEAL --> ROUND_COMPLETE
  ROUND_COMPLETE --> DJ_SELECTION: next round
  ROUND_COMPLETE --> GAME_COMPLETE: last round
  GAME_COMPLETE --> DJ_SELECTION: play again
  GAME_COMPLETE --> LOBBY: back to lobby
```

On top of the round phases are `PAUSED` (the host pauses and every timer freezes) and `RECOVERING`
(the playback device dropped out, or the server restarted with PostgreSQL).

</details>

<details>
<summary><b>⚡ What happens when two people buzz at once</b></summary>

<br>

```mermaid
sequenceDiagram
  autonumber
  participant L as 📱 Liis
  participant M as 📱 Martin
  participant S as Server
  participant E as Engine
  participant T as 📺 TV
  Note over S,E: LISTENING · buzzer window open
  L->>S: buzz (window id)
  M->>S: buzz (window id)
  S->>E: BUZZ by Liis
  E-->>S: accepted, winner = Liis
  S->>E: BUZZ by Martin
  E-->>S: refused · BUZZER_LOCKED (winner Liis)
  S-->>L: ack · you buzzed first!
  S-->>M: ack · Liis was faster
  S-->>T: public state · Liis buzzed!
  Note over L: Liis answers title / artist / year
```

Buzzes are arbitrated synchronously, in the order they reach the server. The process is idempotent
(a retried buzz gets the same answer) and rate-limited. It is tested with a 500-iteration simulation,
a socket test and a Playwright test with real simultaneous presses.

</details>

<details>
<summary><b>🔒 Privacy & security</b></summary>

<br>

- **Hidden means hidden.** The title, artist, year, ids, artwork, suggestions and search results never
  appear in public state or in any payload a guessing player receives before the reveal. This is
  enforced in the engine's snapshot functions and checked by integration and E2E tests.
- **No accounts.** You get a display name and an emoji avatar, and nothing else is collected.
- **Session tokens** are random 256-bit values. The server stores only their SHA-256 hash, and tokens
  are never logged.
- **Abuse limits** cap rooms and sockets per IP (IPv6 grouped by /64), rate-limit join attempts and
  failed room-code lookups, and throttle buzzes and searches per socket.
- **Hardened HTTP:** Helmet headers and CSP, strict CORS, sanitized text everywhere, and `v-html` is
  lint-banned.
- Song lookups on MusicBrainz and Wikipedia send **only the title and artist**.
- Two independent reviews (game logic and races; security and privacy) found 21 issues, and every one
  was fixed with a regression test.

</details>

### 🧰 Tech stack

| Layer | Built with |
|---|---|
| **Web app** | Vue 3 · Pinia · Vue Router · vue-i18n · Vite · vite-plugin-pwa · Web Audio · Socket.IO client |
| **Server** | Node 22 · Fastify (helmet, CORS, rate limit, static) · Socket.IO · zod · pino · PostgreSQL (optional) |
| **Game logic** | Pure TypeScript packages with no clock, randomness or I/O inside (`now`, `rng` and ids are injected) |
| **Tooling** | pnpm 12 workspaces · Turborepo · TypeScript 6 (strict) · ESLint 10 · Prettier · Vitest 5 · Playwright |

### 🗂 Repository layout

```text
firstbeat/
├── apps/
│   ├── web/                    Vue 3 PWA: every screen, TV mode, demo synth, sound effects, i18n
│   └── server/                 Fastify REST + Socket.IO, sessions, room runtimes, persistence
├── packages/
│   ├── shared/                 Domain types, wire protocol, zod schemas, categories, settings
│   ├── game-engine/            The pure, server-authoritative state machine
│   ├── buzzer-engine/          Atomic first-buzz arbitration
│   ├── answer-engine/          Normalization, fuzzy matching, aliases, year tolerance
│   ├── scoring-engine/         Points, speed bonus, penalties, rankings, game stats
│   ├── music-intelligence/     Clip windows: duration-aware, seeded, non-repeating
│   ├── music-provider/         Provider contracts (catalog, playback, auth, capabilities)
│   ├── provider-mock/          Built-in 646-song catalog, demo synth spec, manual cue adapter
│   ├── provider-spotify/       Spotify PKCE auth, catalog + Connect playback (gated)
│   ├── provider-musicbrainz/   Original release years
│   └── provider-wikipedia/     "Did you know?" facts
├── tests/e2e/                  Playwright multiplayer tests
├── design/                     Approved UI/UX concept board
└── docs/                       Spec, architecture, state machine, decisions, status
```

## 🧪 Quality

| | |
|---|---|
| **Unit & integration** | 1,000+ Vitest tests across the packages: the engine (incl. a seeded fuzzer), answer matching (400+ cases), scoring, buzzer, providers with fake APIs, the server over real sockets, and the web stores |
| **End-to-end** | Playwright multiplayer scenarios against the built app, on **mobile Chromium** (Pixel 7), **mobile WebKit** (iPhone 14) and a **1080p TV**: simultaneous buzz, steal, winner-takes-DJ, reconnect, play again, TV privacy, small phones, both languages |
| **Static checks** | TypeScript strict everywhere, `any` banned by lint |
| **Real hardware** | TV mode verified in real Chromium 79 and on an LG webOS TV |

```bash
pnpm check          # typecheck + lint + test + build: the full gate
pnpm test:e2e       # Playwright (builds and starts the app itself)
```

## 🔧 Configuration & commands

| Command | What it does |
|---|---|
| `pnpm dev` | Server + web app with hot reload |
| `pnpm build` | Production builds (web → `apps/web/dist`, server → `apps/server/dist`) |
| `pnpm start` | Production server (also serves the web app) |
| `pnpm typecheck` · `pnpm lint` · `pnpm test` | Strict TypeScript · ESLint · Vitest |
| `pnpm test:e2e` | Playwright multiplayer tests |
| `pnpm check` | All of the above + build |

All configuration comes from environment variables. Copy [`.env.example`](.env.example) to `.env`; every
variable is optional and documented there.

<details>
<summary><b>Most useful variables</b></summary>

<br>

| Variable | Default | What it does |
|---|---|---|
| `PORT` / `HOST` | `3001` / `0.0.0.0` | Where the server listens |
| `WEB_ORIGIN` | `http://localhost:5173` | Allowed browser origin(s) for CORS and sockets |
| `PUBLIC_URL` | first `WEB_ORIGIN` | Base URL for join links and QR codes |
| `DATABASE_URL` | unset (in-memory) | PostgreSQL. Rooms survive a server restart. |
| `TRUST_PROXY` | `false` | Hop count or CIDRs of your reverse proxy (`true` is refused on purpose) |
| `MAX_ROOMS` / `MAX_ROOMS_PER_IP` | `500` / `5` | Room limits |
| `FACTS_ENABLED` | on (off in tests) | "Did you know?" facts from Wikipedia |
| `MUSICBRAINZ_ENABLED` | on | Original release years for Spotify songs |
| `TV_CONTROL_ENABLED` | on (off in tests) | One-click "Show on TV" for LG webOS |
| `SPOTIFY_GAMEPLAY_ENABLED` | `false` | See the warning [above](#-where-the-music-comes-from) |
| `FIRSTBEAT_FAST_TIMERS` | `0` | Shortened phase timers for automated tests |

**Optional PostgreSQL**

```bash
docker compose up -d postgres
DATABASE_URL=postgres://firstbeat:firstbeat_local_only@127.0.0.1:5432/firstbeat pnpm start
```

With a database, room snapshots, session-token hashes and game results are stored, and active rooms
come back after a restart. They return paused in a "recovering" state until the host resumes.

</details>

## 📚 Documentation

| | |
|---|---|
| 📋 [Product specification](docs/PRODUCT_SPECIFICATION.md) | Vision, roles, screens, rules |
| 🎨 [Design system](docs/DESIGN_SYSTEM.md) | Tokens, components and motion, taken from the [concept board](design/ui-ux-concept.png) |
| 🏗 [Architecture](docs/ARCHITECTURE.md) | Packages, runtime flow, privacy, sessions, persistence |
| 🔁 [Game state machine](docs/GAME_STATE_MACHINE.md) | Every phase, transition, timer and edge case |
| 🎵 [Music provider architecture](docs/MUSIC_PROVIDER_ARCHITECTURE.md) · [Spotify feasibility](docs/SPOTIFY_FEASIBILITY.md) | Providers, capabilities, policy |
| 🧪 [Testing strategy](docs/TESTING_STRATEGY.md) | What is tested where, and why |
| 🧭 [Decisions](docs/DECISIONS.md) | Every design decision with its reasoning (D-001 …) |
| 📍 [Project status](docs/PROJECT_STATUS.md) | What's done, what's verified, what's known to be missing |

## 📍 Project status

The initial release is complete and FIRSTBEAT has been played with friends. Since then it has been
growing from their feedback. [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) is the honest source of
truth: it says which features are verified on real devices, which are covered only by tests, and the
known limitations. Some examples:

- iOS Safari audio unlock, haptics, in-app QR scanning and PWA install are not yet tested on real devices.
- Room state and rate limits live in one server process, so it runs as a single instance.
- Spotify gameplay is tested with fakes and stays a private experiment (see above).

<br>

<div align="center">

<img src="apps/web/public/favicon.svg" width="44" alt="">

**FIRSTBEAT** · *Pick. Buzz. Win.*

<sub>A private, non-commercial hobby project made for game nights with friends.<br>
Song titles and artist names belong to their respective owners. FIRSTBEAT never hosts or streams the songs themselves.<br>
Background music: CC0 tracks, see <a href="apps/web/public/music/CREDITS.md">credits</a>. Fonts: Space Grotesk & Inter (SIL OFL).</sub>

</div>
