# FIRSTBEAT — Product Specification

**FIRSTBEAT** — *Pick. Buzz. Win.* — the social music guessing game.

A private, non-commercial hobby project for friends and small gatherings, built to production-grade
standards. Browser-based, mobile-first, no installation (installable as a PWA), no accounts.

## 1. Vision

Friends gather around one shared speaker. Everyone joins a room on their phone. Each round one player
is the **DJ**: they pick a song; the game plays a short clip; everyone else races to hit the buzzer and
name the **title**, **artist** and **release year**. The round's winner becomes the next DJ.

Pillars: **Pick** (choose a track to challenge friends) · **Buzz** (be the fastest to recognize it) ·
**Win** (earn points and take the DJ booth).

## 2. Principles

- Everyone plays — including the host. Hosting, picking music, controlling playback and playing are
  separate responsibilities.
- The DJ role rotates; the DJ cannot guess their own track.
- Game state is server-authoritative; hidden track information never reaches guessing players.
- One shared audio output for the group; phones are controllers, not speakers.
- Feels like a game, not a dashboard. One-handed phone use. No manual refresh. Survives network blips.
- No unnecessary accounts or personal data (display name + generated avatar only).
- Music providers are replaceable and gated by their policies.

## 3. Roles

| Role | Responsibilities |
|---|---|
| Room host | Creates the room, configures rules, starts the game, manages participants, handles exceptions (pause, skip round). Also a normal player. Migrates automatically if the host disconnects. |
| Active DJ | Selects this round's track (suggestions, search, or custom entry in manual mode). Reviews ambiguous answers (dj_review mode). Cannot buzz. Rotates every round. |
| Guessing player | Listens, buzzes, answers, earns points. |
| Playback controller | Executes playback. Demo mode: a chosen device (host phone, laptop or the TV screen). Manual mode: the DJ (who plays the song from their own app on the shared speaker). Spotify mode (gated): the server via API. |
| Spectator | Read-only TV Mode on a television/laptop/projector. Not a player. |

## 4. Playback modes (see DECISIONS.md D-005)

| Mode | Audio | Availability |
|---|---|---|
| **Manual** (default) | The real song, played by the DJ from any source they can legally use (e.g. their own Spotify/Apple Music app via Spotify Connect, AirPlay, Chromecast or Bluetooth). FIRSTBEAT tells the DJ where to cue and when to play/pause. | Always |
| **Demo** | Procedurally synthesized placeholder music in the browser. Never the real recording; labelled as such everywhere. For development, testing and trying the flow. | Always |
| **Spotify** | Spotify Connect playback through the Web API. | Implemented behind a gate; **disabled** — Spotify's Developer Policy prohibits games (SPOTIFY_FEASIBILITY.md). |

## 5. Screens

Landing · Player identity · Create game · Category selection · Lobby · DJ track selection · Waiting for
DJ · Countdown · Listening + buzzer · Answering · Waiting for answer · Answer validation / DJ review ·
Steal · Track reveal · Leaderboard · Final results · TV Mode. Detailed behaviour is in the project brief
and implemented per `docs/GAME_STATE_MACHINE.md`; visuals follow `design/ui-ux-concept.png`
(`docs/DESIGN_SYSTEM.md`).

## 6. Game rules (defaults)

| Setting | Default | Range |
|---|---|---|
| Rounds | 20 | 1–50 |
| Clip duration | 10 s | 5–30 s |
| DJ selection time | 30 s | 10–120 s |
| Answer time | 15 s | 5–60 s |
| Title / Artist / Year points | 10 / 5 / 5 | 1–50 each, each can be disabled |
| Stealing | on | — |
| Re-buzz after a wrong answer | off | — |
| Wrong-answer penalty | off (0) | 0–20 |
| Speed bonus | off (max 5) | 1–20 |
| DJ rotation | Winner Takes DJ | Winner Takes DJ · First Correct · Round Robin · Random |
| Answer validation | DJ review of ambiguous answers | Automatic · DJ review |
| Year tolerance | ±0 | 0–5 |
| Random clip start | on | — |
| Categories | Free Choice | 17 categories; same kind OR-ed, different kinds AND-ed |

## 7. Categories

Free Choice, Estonian Music, 1970s, 1980s, 1990s, 2000s, 2010s, 2020s, Pop, Rock, Country, Dance & EDM,
Hip-Hop, Eurovision, Christmas, Movie Soundtracks, Custom Playlist. Combinations such as
"Estonian + 1990s" are supported. Each catalog declares per filter kind whether it is *reliable*,
*approximate* or *unsupported*; the UI shows this instead of implying precision. The built-in catalog's
decades are reliable (curated original years); genre/region/theme tags are curated judgement calls
(approximate). Custom Playlist requires a playlist-capable provider (none enabled) — in manual mode the
DJ can instead enter any song by hand.

## 8. Localization

Estonian (default) and English. Brand, tagline, song titles and artist names are never translated.

## 9. Non-goals (initial release)

Accounts, public matchmaking, monetization, uploading or streaming audio files, per-phone synchronized
playback, audio fingerprinting/analysis.
