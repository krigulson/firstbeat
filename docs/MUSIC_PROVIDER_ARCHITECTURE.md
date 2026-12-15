# FIRSTBEAT — Music Provider Architecture

_Last updated: 2026-12-14_

This document describes how FIRSTBEAT finds songs, plays them, and keeps the answer secret. It covers
`packages/music-provider` (contracts), `packages/provider-mock` (built-in catalog, demo and manual
playback), `packages/provider-spotify` (gated Spotify adapter) and `packages/music-intelligence` (clip
selection).

Decision record: **D-005** in `DECISIONS.md`. Spotify-specific findings: `SPOTIFY_FEASIBILITY.md`.

## 1. Responsibilities

| Piece                 | Contract (`@firstbeat/music-provider`)               | Responsibility                                                                  | Implementations                                                  |
| --------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Catalog               | `CatalogProvider`                                    | Song facts: suggestions for the DJ, search, `getTrack`, category support        | `createBuiltinCatalog` (default), `createSpotifyCatalog` (gated) |
| Custom tracks         | `CustomTrackFactory`                                 | Turns a DJ-typed title/artist/year into a `Track` (manual mode)                 | `createCustomTrack`                                              |
| Playback, client side | `ClientPlaybackAdapter`                              | Converts "prepare track X at clip Y" into the payload for a browser or a person | `demoPlaybackAdapter`, `manualPlaybackAdapter`                   |
| Playback, server side | `ServerPlaybackProvider` / `ServerPlaybackSession`   | Server drives a remote player through a provider API and reports observed state | `createSpotifyPlaybackProvider` (gated)                          |
| Auth                  | `AuthProvider`                                       | Optional OAuth connection for providers that need a user account                | `createSpotifyAuthProvider` (gated)                              |
| Clip selection        | `selectClipWindow` (`@firstbeat/music-intelligence`) | Where inside the recording the round's clip starts                              | default strategy pipeline                                        |

Composition rules:

- The **game engine never imports providers**. It calls `selectClipWindow` and emits `PlaybackRequest`
  effects; the server's `PlaybackCoordinator` translates them into provider calls and feeds observed
  playback state (`ready` / `playing` / `paused` / `stopped` / `error`) back into the engine.
- Catalog and playback are independent. Today's playable combinations are _built-in catalog + demo_ and
  _built-in catalog (or custom tracks) + manual_. Spotify catalog + Spotify playback exists only behind
  the gate.
- No Spotify-specific code lives outside `packages/provider-spotify` and the server's provider registry.

## 2. Capability negotiation

Providers describe what they can do; the server and UI must never assume more.

**Catalog** — `capabilities()` returns `CatalogCapabilities`:

| Field                                | Built-in catalog                                          | Spotify catalog (gated)                      |
| ------------------------------------ | --------------------------------------------------------- | -------------------------------------------- |
| `search` / `suggestions`             | yes / yes                                                 | yes / yes (random `year:`-filtered searches) |
| `playlists`                          | no                                                        | no (playlist import not implemented)         |
| `artwork`                            | no                                                        | yes (album art, with link back to Spotify)   |
| `filters.decade`                     | `reliable` (hand-curated years)                           | `approximate` (album release date)           |
| `filters.genre` / `region` / `theme` | `approximate` (editorial tags)                            | `unsupported`                                |
| `originalReleaseYear`                | `reliable` (32 tracks individually `approximate`, see §5) | `approximate`                                |
| `durations`                          | yes (approximate)                                         | yes                                          |

`categorySupport(categoryIds)` answers for a concrete combination: `supported`, the **worst** reliability
among the filter kinds the combination uses, and an estimated track count when the provider knows it.
The create-game UI must label `approximate` filters as such and disable `unsupported` ones; it must never
present an approximate filter as exact. Combination semantics (OR within a kind, AND across kinds) are
defined once in `matchesCategories` (`@firstbeat/shared`).

The `custom` category means "a provider playlist". The built-in catalog has none, so it reports
`supported: false`; in manual mode the DJ types custom tracks instead.

**Availability** — `availability()` returns `{ available: true }` or a stable reason code that the client
maps to i18n text: `not_configured`, `policy_restricted`, `not_authorized`, `premium_required`,
`no_device`, `error`. `spotifyAvailability(config)` returns `policy_restricted` whenever
`SPOTIFY_GAMEPLAY_ENABLED` is not exactly `true`, before any other check.

**Playback** — `PlaybackCapabilities`:

|                                            | demo            | manual                              | spotify (gated) |
| ------------------------------------------ | --------------- | ----------------------------------- | --------------- |
| `execution`                                | `client_device` | `human_operator`                    | `server_api`    |
| `isRealAudio`                              | **false**       | true (a person plays the real song) | true            |
| `startAtPosition` / `pauseResume` / `seek` | yes / yes / yes | yes / yes / no                      | yes / yes / yes |
| `requiresUserAuth` / `requiresPremium`     | no / no         | no / no                             | yes / yes       |

`isRealAudio: false` is the machine-readable form of the rule "never describe demo audio as the real
recording".

## 3. The three playback execution styles

### 3.1 `client_device` — demo (synthesized placeholder audio)

1. Engine: `PLAYBACK prepare(track, clip)`.
2. Server: `demoPlaybackAdapter.buildSource(track, clip)` → `{ kind: 'demo', spec: DemoAudioSpec }`
   (the server's `PlaybackCoordinator` caches the source per game + round + track, see below).
3. Server → the designated playback controller socket (host phone, laptop or TV):
   `playback:command { action: 'prepare', source, clip: { startMs: 0, durationMs } }` — the real clip
   start is never sent to a demo controller (the synth does not need it and it hints at the track).
4. The browser synthesizes music from the spec with WebAudio and reports `ready`; later `play` at a
   server timestamp, `pause`, `resume`, `stop` — each acknowledged with a `playback:report`.

The spec (`seed`, `bpm` 80–140, `rootSemitone` −9…+2, `scale`, `timbre`) is drawn from **fresh crypto
randomness on every `buildSource()` call** (`createDemoSpec(rng)`); it is independent of the track and
the clip. Earlier versions derived it from `hash(salt, trackId)`, which made the same song sound the
same in every room and game of a server run: the default demo controller is the host — a guessing
player — who could learn to recognise songs by their demo tune. Now the same song sounds different in
every round, game and room. So that a re-sent prepare (e.g. after the controller reconnects) still plays
the same music, the server's `PlaybackCoordinator` caches the source per (game number, round number,
track id); the cache key never leaves the server. The spec carries no title, artist, year, id, duration
or clip offset.

### 3.2 `human_operator` — manual (the DJ plays the real song)

1. Engine: `PLAYBACK prepare(track, clip)`.
2. Server: `manualPlaybackAdapter.buildSource` → `{ kind: 'manual', cue: { title, artists, startMs } }`.
3. Server → **the DJ's socket only**. The DJ cues the song in their own music app (any source they can
   legally use) on the shared speaker, confirms `ready`, and follows the play/pause prompts.

The cue contains the answer, so it must only ever reach the DJ, who chose the track and does not compete
that round. Timing is human: the engine uses the longer `prepareManualTimeoutMs` for this mode.

### 3.3 `server_api` — Spotify Connect (gated, disabled)

`ServerPlaybackSession` per room: `prepare` checks for a controllable device and reports `ready` (it does
not pre-start playback), `play` waits until the scheduled server time and calls
`PUT /me/player/play { uris, position_ms }`, then polls `GET /me/player` and reports `playing` **only
after** Spotify reports the expected track playing. A 2xx from a command is never treated as audible
playback. `pause`/`stop` are confirmed the same way. Commands never throw; failures are reported with
stable codes (`not_authorized`, `premium_required`, `no_device`, `rate_limited`,
`playback_not_confirmed`, …). Details and the policy blockers: `SPOTIFY_FEASIBILITY.md`.

## 4. Privacy guarantees

The full `Track` exists only on the server until `TRACK_REVEAL`. What each recipient can receive:

| Recipient                                                   | Before reveal                                                                                      | After reveal                                                               |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Guessing players, spectators, TV view                       | Nothing about the track (public state is answer-free; enforced by the engine's snapshot functions) | `RevealedTrack` (title, artists, year + reliability, artwork, attribution) |
| Current DJ                                                  | `TrackCandidate`s (suggestions/search results issued to them); in manual mode the cue sheet        | same                                                                       |
| Demo playback controller (may be a guessing player's phone) | Opaque, per-round random `DemoAudioSpec` + clip `durationMs` (`startMs` is always 0)               | —                                                                          |
| Spotify (gated mode only)                                   | Server-side API calls with the connected account's token; tokens never leave the server            | —                                                                          |

Additional guarantees implemented in the providers:

- Catalog methods return deep copies; callers cannot mutate the catalog.
- Demo specs contain only numbers and fixed enum strings (tested for every catalog track) and do not
  depend on the track (tested: same random stream → same spec for different tracks).
- The Spotify token store never serializes or inspects to a string containing tokens; auth errors never
  echo codes, verifiers or tokens; nothing in the providers logs.

## 5. The built-in catalog

`BUILTIN_TRACKS` (`packages/provider-mock/src/catalog`) contains **646 real, well-known recordings**
described by facts only: title, artists, original release year, approximate duration, editorial tags and
answer aliases. It stores **no audio, artwork, lyrics or third-party content**, and has
`version: 'original'`, `yearSource: 'curated'`, `artworkUrl: null`, `attribution: null`.

| Category | Tracks |     | Category    | Tracks |
| -------- | ------ | --- | ----------- | ------ |
| 1970s    | 99     |     | pop         | 398    |
| 1980s    | 135    |     | rock        | 187    |
| 1990s    | 107    |     | country     | 41     |
| 2000s    | 101    |     | dance       | 141    |
| 2010s    | 105    |     | hiphop      | 57     |
| 2020s    | 53     |     | eurovision  | 92     |
| estonian | 36     |     | christmas   | 31     |
|          |        |     | soundtracks | 78     |

Sample combinations: Estonian + 1990s 6, Estonian + 2000s 13, Estonian + 2010s 11, Country + 2000s 9,
Dance + 2010s 31, Christmas + 2010s 7. The 46 tracks from 1953–1969 have no decade category; they appear
in "free" play and in the genre/theme categories.

**Curation method**

- Only songs whose identity and first-release year the curators were confident about are included;
  uncertain candidates were left out rather than guessed.
- Original recordings only. Well-known covers or re-recordings (where the famous version is not the first
  release) were excluded, because the year would be ambiguous.
- `originalYear` = first release of that recording (album or single, whichever came first). Example:
  "Hollaback Girl" is 2004 (album), not 2005 (single).
- Eurovision entries use the contest year. Songs chosen through Estonia's national finals (Eurolaul,
  Eesti Laul) were often published weeks before the final, sometimes in the preceding December, so those
  32 tracks carry `yearReliability: 'approximate'` instead of claiming a verified date.
- Years are restricted to 1950–2026 by the data tests, so a few pre-1950 classics are not included.
- Durations are typical album/single lengths and only steer clip selection.
- Genre, region and theme tags are judgement calls (e.g. what counts as "dance"), so those filters are
  declared `approximate`. "Estonian" includes every song that represented Estonia at Eurovision, even
  when the performer is not Estonian.

**Ids** are `builtin:<slug of primary artist + title>` and stay stable as long as those two fields do;
correcting a title or primary artist changes the id. Aliases that only differ by punctuation, diacritics
or `&`/`and` are dropped automatically, since search and the answer engine already fold those.

**Validation** (`test/catalog-data.test.ts`): unique well-formed ids, no duplicate artist+title, years
1950–2026, durations 1–15 min, valid tags, ≥ 15 tracks in every filterable category, and the key
combinations non-empty.

**Search** is diacritic- and case-insensitive, ignores punctuation, and ranks exact title > title prefix >
exact artist > title substring > artist match > all query words present (across title and artist, e.g.
"queen bohemian"). `suggest` shuffles eligible tracks with the injected seeded rng, excludes played ids
and prefers distinct primary artists per batch.

**Adding tracks**: add a `song(...)` line to the matching `src/catalog/data/*.ts` module, then run
`pnpm --filter @firstbeat/provider-mock test`. If you are not sure of the first-release year, leave the
song out.

## 6. Custom tracks

`createCustomTrack(input, newId)` → `custom:<id>`, provider `custom`, `yearSource: 'user_entered'`,
`yearReliability: 'approximate'` when a year was typed (it is unverified) or `'unsupported'` when not,
`durationMs: null` (clip selection then uses its unknown-duration fallback), no tags, version `unknown`.
Input must first be validated with `customTrackSchema`; the factory re-checks non-empty fields and an
integer year.

## 7. Adding a provider

1. Implement `CatalogProvider` and/or a playback contract in a new `packages/provider-<name>`. Declare
   capabilities honestly, especially `filters`, `originalReleaseYear` and `isRealAudio`.
2. Map provider data to `Track` with an honest `yearSource`/`yearReliability`. A release date that may
   belong to a remaster or compilation is `provider_release_date` + `approximate`; only a provider that
   explicitly exposes the original release may use `provider_original`.
3. Set `version` and use version-specific ids, so clip markers authored for one recording are never
   applied to another (§8).
4. Put the provider behind an availability gate and **review its terms for game/quiz use before enabling
   gameplay**. Register it in the server's provider registry and `ProviderInfo`.
5. Route all HTTP through an injectable `fetch` and test with fakes, not the network.

Ideas, none of them evaluated legally yet:

- **MusicBrainz** — metadata only. **In use since D-015** (`packages/provider-musicbrainz`): supplies the
  original release year of Spotify tracks (`yearSource: 'reference_database'`). One request per second,
  identifying User-Agent, frequent 503 "busy" answers → always optional with a fallback.
- **Apple Music (MusicKit)** and **YouTube** — playback-capable, but both have developer terms and
  attribution/display rules that need the same review as Spotify before any game use.

## 8. Clip selection and music intelligence

`selectClipWindow` (`@firstbeat/music-intelligence`) is pure and deterministic for a given rng. It runs a
pipeline of `ClipStrategy` objects; the first strategy that returns a window wins, and the selector then
re-checks that the window fits inside the track.

| Order | Strategy         | When                                           | Result                                                                                                                                                                                        |
| ----- | ---------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | short track      | duration known and ≤ clip length               | start 0, clip shortened to the track (`fixed_offset`)                                                                                                                                         |
| 2     | curated marker   | markers whose `trackId` equals this track's id | random marker (earliest when `randomStart: false`); prefers markers where the clip fits and that were not played (`curated_marker`)                                                           |
| 3     | unknown duration | `durationMs` null/invalid                      | 30 s, ±5 s jitter when random (`fallback_unknown_duration`)                                                                                                                                   |
| 4     | fixed offset     | `randomStart: false`                           | min(30 s, 25 % of the track), whole seconds; steps by clip lengths to avoid played windows (`fixed_offset`)                                                                                   |
| 5     | random window    | otherwise                                      | random start that skips the intro (≥ max(15 s, 12 %)) and outro (≥ max(20 s, 10 %)); on short tracks the margins shrink so at least half of the free space stays selectable (`random_window`) |

Starts are snapped to whole seconds (easy to cue by hand), or to 100 ms when the range is narrower.
Windows overlapping `previousStartsMs` for the same track are avoided first inside the preferred range,
then anywhere in the track; if every position overlaps, the start farthest from all previous starts is
used. Property tests check thousands of random seeds, durations and clip lengths.

**What it does not do:** it does not analyse audio and does not claim to find choruses, hooks or vocals.
"Interesting" segments enter only through curated markers or future authorized data.

**Roadmap**

- **Version-specific markers.** A `ClipMarker` is valid only for the exact recording id it was authored
  for. Remasters, radio edits and live versions have different timings, so a marker for
  `builtin:queen-bohemian-rhapsody` must never be applied to a Spotify remaster of the same song.
- **Authorized segment data.** If a licensor or provider offers segment data under terms that allow it,
  a strategy can turn it into markers. There is no such source today.
- **Difficulty estimation.** A strategy could bias the start (intro = hard, refrain = easy) using
  markers, returning `null` when there is no data so the defaults apply.
- **Adaptive difficulty.** A wrapper strategy could choose between the above per round, based on how
  quickly the room has been answering.

Custom strategies plug in with `createClipSelector([myStrategy, ...DEFAULT_CLIP_STRATEGIES])`.
