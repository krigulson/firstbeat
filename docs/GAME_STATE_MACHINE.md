# FIRSTBEAT — Game State Machine

> Status: **implemented** (`packages/game-engine`, `packages/buzzer-engine`). Facade contract:
> `packages/game-engine/src/contract.ts`. The transition table lives in
> `packages/game-engine/src/transitions.ts` (`PHASE_TRANSITIONS`, `COMMAND_PHASES`).
> Timing constants live in `packages/shared/src/constants.ts` (`TIMING`).
> Paragraphs marked **Decision** record behaviour chosen where the original spec was ambiguous.

The Game Engine is a pure, synchronous, server-authoritative state machine for **one room**.
It never reads the wall clock, never performs I/O, and never trusts client-provided timestamps,
scores or roles. The server feeds it authenticated commands plus `now`, and calls `tick(now)` when
`nextDeadline()` is reached.

**Server contract notes.**
- `handle()` never processes deadlines. Time-sensitive checks are evaluated against `now` instead
  (a buzz at/after `closesAt` is too late; an answer after the answering deadline is `STALE`), and
  the phase moves on when the server calls `tick(now)`. Runtimes should call `tick(now)` whenever
  `nextDeadline() <= now`, including right before handling a command.
- `nextDeadline()` may return a time in the past (e.g. a grace period that became actionable when a
  player reconnected): schedule the timer for "now".
- `tick(now)` processes every due deadline **at its own scheduled time**, cascading through phases,
  so a late tick yields exactly the same timeline as an on-time one.
- Atomicity: `handle()` / `tick()` work on a copy of the state and commit only on success. A
  rejected command never changes state or the version; an unexpected internal failure returns
  `INTERNAL` and also leaves the state untouched. The version bumps only when the committed state
  actually changed (no-ops such as a duplicate buzz or an unchanged latency do not bump it).

## 1. Phases

| Phase | Purpose | Ends when | Timer |
|---|---|---|---|
| `LOBBY` | Players gather, host configures settings | Host `START_GAME` | none |
| `DJ_SELECTION` | Announce the round's DJ (animation) | timer | `djAnnounceMs` |
| `TRACK_SELECTION` | DJ picks a track; others wait | DJ `SELECT_TRACK`, or deadline → auto-select | `trackSelectionTimeSec` (+ `preparePlaybackTimeoutMs` while an automatic track is awaited) |
| `PREPARING_PLAYBACK` | Playback controller cues the clip | controller reports `ready` | `preparePlaybackTimeoutMs` (manual: `prepareManualTimeoutMs`) |
| `COUNTDOWN` | Synchronized 3 → 2 → 1 | timer; then `play` is issued | `countdownMs` |
| `LISTENING` | Clip plays; buzzer open | accepted `BUZZ`, or buzz window closes | clip + `buzzGraceAfterClipMs` |
| `BUZZ_LOCKED` | "X buzzed!" moment; playback paused | timer | `buzzLockedMs` |
| `ANSWERING` | Winner types answers | `SUBMIT_ANSWER`, or deadline (= empty submission) | `answerTimeSec` |
| `ANSWER_VALIDATION` | Evaluate; optional DJ review; show result | review done + result shown | `djReviewTimeoutMs` / `answerResultMs` |
| `STEAL` | Buzzer reopens for remaining criteria; playback resumes | accepted `BUZZ`, or window closes | see §4.8 |
| `TRACK_REVEAL` | Reveal track, attempts, points, next DJ | timer | `trackRevealMs` |
| `ROUND_COMPLETE` | Leaderboard with rank changes | timer | `roundCompleteMs` |
| `GAME_COMPLETE` | Podium, stats; Play Again / Return to Lobby | host action | none |
| `PAUSED` | Host paused; all timers frozen | host `RESUME` | none |
| `RECOVERING` | Automatic suspension after a fault | condition cleared or host action | none |
| `ABORTED` | Room closed / everyone left | terminal | none |

**Suspension overlay.** `PAUSED` and `RECOVERING` are an overlay on top of the round phase that was
running: the public `phase` is `PAUSED`/`RECOVERING`, `suspendedPhase` is the underlying phase,
`deadline` is `null` and the underlying phase timer is frozen as "remaining ms". A few membership
events change the underlying phase while the overlay stays (see §7).

## 2. Transitions

```
LOBBY ──START_GAME──▶ DJ_SELECTION ──timer──▶ TRACK_SELECTION
TRACK_SELECTION ──SELECT_TRACK / auto──▶ PREPARING_PLAYBACK
PREPARING_PLAYBACK ──report ready──▶ COUNTDOWN ──timer──▶ LISTENING
LISTENING ──BUZZ accepted──▶ BUZZ_LOCKED ──timer──▶ ANSWERING
LISTENING ──window closed, no buzz──▶ TRACK_REVEAL            (endReason: time_expired)
ANSWERING ──SUBMIT_ANSWER / deadline──▶ ANSWER_VALIDATION
ANSWER_VALIDATION ──done, open criteria & stealing & eligible players──▶ STEAL
ANSWER_VALIDATION ──done, all criteria resolved──▶ TRACK_REVEAL      (all_resolved)
ANSWER_VALIDATION ──done, no eligible players / stealing off──▶ TRACK_REVEAL (no_eligible_players)
STEAL ──BUZZ accepted──▶ BUZZ_LOCKED
STEAL ──window closed──▶ TRACK_REVEAL                              (time_expired)
TRACK_REVEAL ──timer──▶ ROUND_COMPLETE
ROUND_COMPLETE ──timer, rounds left──▶ DJ_SELECTION (next round)
ROUND_COMPLETE ──timer, last round──▶ GAME_COMPLETE
GAME_COMPLETE ──PLAY_AGAIN──▶ DJ_SELECTION (gameNumber+1, scores reset)
GAME_COMPLETE ──RETURN_TO_LOBBY──▶ LOBBY (scores reset)
any round phase ──PAUSE──▶ PAUSED ──RESUME──▶ previous phase (remaining time restored; see §8)
PREPARING/COUNTDOWN/LISTENING ──fault──▶ RECOVERING ──cleared / host RESUME / SKIP_ROUND──▶ safe phase
any in-game phase ──END_GAME──▶ GAME_COMPLETE (results over rounds played so far)
round phase before reveal ──SKIP_ROUND──▶ TRACK_REVEAL (skipped) or next round's DJ_SELECTION if no track yet
any phase ──last player leaves──▶ ABORTED (effect ROOM_EMPTY)
```

Additional transitions the implementation needs (all in `PHASE_TRANSITIONS`):

| From | To | When |
|---|---|---|
| `DJ_SELECTION`, `TRACK_SELECTION` | `DJ_SELECTION` | round abandoned without a track (SKIP_ROUND, no automatic track) → next round |
| `TRACK_SELECTION` | `TRACK_SELECTION` | DJ replaced (left, or offline in manual mode) → selection restarts |
| `PREPARING_PLAYBACK` | `PREPARING_PLAYBACK` | playback controller changed → prepare re-issued |
| `COUNTDOWN`, `LISTENING` | `PREPARING_PLAYBACK` | controller changed mid-clip → re-prepare on the new device |
| `COUNTDOWN` | `STEAL` | re-entry countdown after a paused/recovered steal window |
| `BUZZ_LOCKED` | `ANSWER_VALIDATION` | the answering player left (empty submission) |
| `PAUSED`, `RECOVERING` | any round phase | resume / re-prepare / skip / DJ replaced |
| `PAUSED` | `RECOVERING` | `RECOVER_AFTER_RESTART` while paused |

Every phase step the engine takes is asserted against the table (a violation is a bug and throws);
tests cover the table and a randomized command fuzzer checks it never trips. Commands outside their
allowed phases (`COMMAND_PHASES`) return `INVALID_PHASE`.

## 3. Command validation (every command)

`ABORTED` rooms reject every command with `ROOM_CLOSED`. Otherwise each command is checked, in order, for:

1. **Membership** – `by` / `playerId` exists in the room (else `PLAYER_NOT_FOUND`).
2. **Permission** – host-only commands (`UPDATE_SETTINGS`, `KICK`, `TRANSFER_HOST`, `SET_PLAYBACK_CONTROLLER`,
   `START_GAME`, `PAUSE`, `RESUME`, `SKIP_ROUND`, `END_GAME`, `PLAY_AGAIN`, `RETURN_TO_LOBBY`) → `NOT_HOST`;
   DJ-only (`SELECT_TRACK`, `REVIEW_DECISION`) → `NOT_DJ`; `PLAYBACK_REPORT` only from the current
   controller → `NOT_PLAYBACK_CONTROLLER`.
3. **Round** – `roundNumber` must equal the current round (else `STALE`).
4. **Phase** – command valid in the current phase (else `INVALID_PHASE`).
5. **Eligibility** – e.g. buzzing (see §5) → `NOT_ELIGIBLE`.
6. **Idempotency / duplicates** – `buzzId`, `attemptId`, `commandId`, `reviewId` already processed →
   `DUPLICATE` (no state change). Re-sending the same accepted buzz returns the same outcome.

A rejected command never changes state or bumps the version.

**Decisions / refinements.**
- For `BUZZ` and `SUBMIT_ANSWER`, an already processed `buzzId` / `attemptId` is recognised right after
  the membership check, so retries get the same answer even after the phase moved on: the winner's
  re-sent buzz returns `ok` (no effects), a losing buzz returns its original error, a re-submitted
  answer returns `DUPLICATE`.
- Rejected buzzes are still recorded in the buzzer's idempotency/rate-limit ledger (not observable,
  no version bump).
- `START_GAME` during a game → `GAME_IN_PROGRESS`. Start blockers map to errors: `NOT_ENOUGH_PLAYERS`
  → `NOT_ENOUGH_PLAYERS`; `PLAYBACK_CONTROLLER_MISSING` / `PLAYBACK_NOT_READY` / `PROVIDER_UNAVAILABLE`
  → `PROVIDER_UNAVAILABLE` (message = blocker). `PLAY_AGAIN` uses the same checks.
- `SKIP_ROUND` with `by: 'system'` (the server's answer to `REQUEST_AUTO_TRACK`) is accepted only while
  an automatic track is awaited; otherwise `STALE` (protects against a late skip hitting the next round).
- `KICK` of yourself → `INVALID_PAYLOAD`; `TRANSFER_HOST` to a disconnected player → `NOT_ELIGIBLE`
  (to yourself: no-op); `PLAYER_JOIN` with an existing id → `DUPLICATE`, beyond `MAX_PLAYERS_PER_ROOM`
  → `ROOM_FULL`; `SELECT_TRACK` of a track for which no enabled criterion can be scored (only `year`
  enabled and the year unknown) → `TRACK_NOT_AVAILABLE`.
- Buzzer outcomes map to errors as: locked → `BUZZER_LOCKED` (message `winner:<playerId>`; the winner is
  also `round.activeBuzz.playerId` in the public state); no window / stale window / closed / too early /
  too late → `BUZZER_CLOSED` (message = reason); ineligible → `NOT_ELIGIBLE`; spam → `RATE_LIMITED`.

## 4. Round lifecycle details

### 4.1 Starting
`START_GAME` requires `canStart.ok`: ≥ `MIN_PLAYERS_TO_START` connected players, a connected
playback controller where the mode needs one (demo: a designated participant/spectator; manual: the DJ;
spotify: provider status `ready`). Scores reset to 0, `gameNumber` increments, round 1 begins.
The **first DJ is chosen uniformly at random** among connected players.

**Decision:** `PROVIDER_STATUS` only affects `spotify` mode (initially `not_ready` →
`PLAYBACK_NOT_READY`; `unavailable` → `PROVIDER_UNAVAILABLE`). Demo readiness is "controller
connected"; manual mode is always ready (any connected DJ can play).

### 4.2 DJ_SELECTION
Assigns `round.djId`, emits `dj_assigned`, emits `REQUEST_SUGGESTIONS` (categories + played track ids
of this game) so suggestions are ready when TRACK_SELECTION starts. `previousRanks` is captured here.
If the DJ chosen at the previous reveal is no longer connected (or left), the next connected player
in seat order after them takes the round.

### 4.3 TRACK_SELECTION
- `SET_SUGGESTIONS` stores server-side `Track[]` (already played tracks and duplicates are dropped); the
  DJ's private state gets `TrackCandidate[]`. Accepted in DJ_SELECTION/TRACK_SELECTION (also while
  paused) until a track is locked.
- `SELECT_TRACK` (DJ): the track must not be in the played list (`TRACK_ALREADY_PLAYED`).
  The engine picks the clip with `selectClipWindow` (music-intelligence) using the track duration,
  `clipDurationSec`, `randomClipStart`, the injected rng and the clip starts already used for that
  track in this room. Criteria for the round are the enabled criteria; **`year` is `closed` for the
  round if the track's `originalYear` is null** (cannot be scored). Emits `track_locked`.
- Deadline: auto-select a random eligible track from the stored suggestions (`autoSelected = true`). If
  there are none, emit `REQUEST_AUTO_TRACK`; if the server cannot provide one it sends `SKIP_ROUND`.
  **Decision:** while the automatic track is awaited the phase gets a safety timer of
  `preparePlaybackTimeoutMs`; if neither a track nor usable suggestions arrive, the round is abandoned
  (next round; it still counts towards `rounds`, so an empty catalog cannot loop forever). A track
  selected while waiting is marked `autoSelected`; suggestions arriving while waiting are auto-picked.
- If the DJ is **disconnected** for `djDisconnectGraceMs` during TRACK_SELECTION, auto-select early
  (demo/spotify).
- Manual playback mode requires the DJ to operate playback: if the DJ stays disconnected for
  `djDisconnectGraceMs`, the DJ is replaced (next connected player in seat order) and TRACK_SELECTION
  restarts with a fresh timer (same round number). If nobody can take over, the normal deadline
  auto-selects and PREPARING_PLAYBACK goes to `RECOVERING (dj_lost)`.

### 4.4 PREPARING_PLAYBACK
Emits `PLAYBACK prepare` to the controller (demo: designated participant, default the host — may be
a spectator; manual: the DJ; spotify: `server`). Waits for a `PLAYBACK_REPORT` with `status: 'ready'`
and the matching `commandId`.
- Timeout or `error` report → `RECOVERING` (`playback_error`); host may `RESUME` (retry prepare),
  `SKIP_ROUND` (reveal with `endReason: playback_failed`), or change the controller (re-prepares on it).
  A late `ready` for the latest prepare clears the fault automatically.
- Controller unreachable when the prepare is due → `RECOVERING` (`playback_controller_lost`, or
  `dj_lost` in manual mode).
- Reports: `from` must be the current controller; an unknown `commandId` → `STALE`; a report for a
  superseded command is acknowledged and ignored; the same `(commandId, status)` twice → `DUPLICATE`.

### 4.5 COUNTDOWN → LISTENING
At COUNTDOWN start the engine emits `PLAYBACK play` with `atServerTime = countdownEnd`
(the device schedules the start; manual DJs are told "PLAY NOW" at that moment).
When the countdown ends the engine enters LISTENING and opens buzz window #1:
`opensAt = countdownEnd`, `closesAt = countdownEnd + clipDurationMs + buzzGraceAfterClipMs`.
The controller must report `playing` within `playbackStartTimeoutMs`, otherwise → `RECOVERING`
(`playback_error`). Public `playback.positionMs/updatedAt` lets clients render clip progress
(`position = positionMs + (serverNow − updatedAt)`, clamped to `clipDurationMs`).

**Decision:** the start timeout is measured from the scheduled start (`atServerTime +
playbackStartTimeoutMs`), is enforced only in LISTENING, and not in manual mode (a human operator's
report is advisory). An `error` report for the play command in COUNTDOWN/LISTENING → `RECOVERING`.

The **buzzer never opens before LISTENING begins and the prepare `ready` report was received**.

### 4.6 Buzzing (see §5) → BUZZ_LOCKED → ANSWERING
On the accepted buzz: close the window, emit `buzz_accepted`, emit `PLAYBACK pause`, record the clip
position at the buzz (`now - playStartedAt + fromClipMs`, clamped to the clip). After `buzzLockedMs`,
ANSWERING starts with `deadline = now + answerTimeSec` (the `attemptId` is generated at the buzz and
exposed to the answering player from ANSWERING on). The answering player's private state lists the
criteria still `open` that they may answer (excluding criteria they already answered wrong).

`reactionMs` is window-relative (ms from the window opening to the server receiving the buzz, with
paused time excluded). It feeds the speed bonus (first buzz of the round only) and statistics.

### 4.7 ANSWERING → ANSWER_VALIDATION
`SUBMIT_ANSWER` (only the answering player, matching `attemptId`, once) or the deadline (treated as an
empty submission). Fields for criteria not offered are ignored (and dropped from the stored answer).
Evaluation uses `evaluateAnswer` (answer-engine):
- `correct` → correct; `incorrect` → incorrect; empty → not_attempted.
- `close`: `validationMode = automatic` → incorrect. `dj_review` → a `PendingReview` is created for the
  DJ for each close criterion; ANSWER_VALIDATION waits up to `djReviewTimeoutMs`. `REVIEW_DECISION`
  accepts/rejects; timeout → reject (conservative). If the DJ is disconnected, reject immediately
  (also when the DJ disconnects during the review).
Then `computeAward` (scoring-engine) produces points; criteria judged correct become `awarded` to the
player (never re-awarded); the score is updated with `applyScoreDelta` (never below 0). Emit
`answer_result`. The result is shown for `answerResultMs`, then the next phase is chosen per §2.

**Decision:** an attempt's `points` (public attempt result, `answer_result`, reveal) is the net total
`criterionPoints + speedBonus − penalty`; `speedBonus` and `penalty` are shown separately as breakdown.

### 4.8 STEAL
Opens a new buzz window for criteria still open. Eligible: not the DJ, and either never buzzed this
round (including players who joined mid-round), or (`rebuzzAfterWrong`) has at least one open criterion
they have not answered wrong. Connection is checked when buzzing; if no eligible player is connected,
the round goes straight to TRACK_REVEAL (`no_eligible_players`).
Playback resumes (`PLAYBACK resume`, `atServerTime = now + playbackLeadMs`, `fromClipMs` = position at
pause) if clip time remains **and the controller still has the clip prepared and is connected**;
otherwise the steal runs silently (players already heard the clip — a lost device never blocks).
Window = `max(remainingClipMs + buzzGraceAfterClipMs, stealMinWindowMs)`, plus `playbackLeadMs` inside
the max when playback resumes. Emit `steal_opened`.

### 4.9 TRACK_REVEAL → ROUND_COMPLETE
Emit `PLAYBACK stop`. Build `RevealInfo` (track, clip, every resolved attempt's answer text + verdicts +
points, round points, `nextDjId` — `null` in the last round — and `endReason`). Add the track id to the
played list. Emit `round_revealed`. Then ROUND_COMPLETE shows the leaderboard (`previousRanks` = ranks
at the start of the round). Unfinished attempts of a skipped round are discarded.

## 5. Buzzer rules (buzzer-engine)

- A buzz must reference the **current open `windowId`**; otherwise `BUZZER_CLOSED` (`STALE` window).
- Buzzes received before `opensAt` → rejected (too early); at/after `closesAt` → rejected (too late). The
  engine closes the window on `tick` at `closesAt`.
- The **first eligible buzz processed** for an open window wins (server receive order; single-threaded,
  so atomic). Every later buzz in that window gets `{ accepted: false, winnerId }` (`BUZZER_LOCKED`).
- Duplicate `buzzId` → same outcome as the first time (idempotent), no state change.
- The DJ can never buzz (`NOT_ELIGIBLE`). Disconnected players cannot buzz.
- Per-player spam protection: more than `RATE_LIMITS.buzzPerSecond` buzz attempts per second are
  rejected with `RATE_LIMITED` before arbitration (also enforced at the socket layer).
- Client timestamps are never accepted. Measured latency is exposed for diagnostics only.

Fairness note: the winner is whoever's buzz **reaches the server** first. Network latency differences
between players are real and are not compensated; we expose latency so players can see it.

**buzzer-engine API** (pure functions over plain JSON data; never mutates its input):
`createBuzzerState()`, `openWindow(state, { id, eligiblePlayerIds, opensAt, closesAt })` (replaces the
current window — used again for steal windows with a new eligible set; window ids must be unique),
`closeWindow(state, now)`, `closeExpiredWindow(state, now)`, `isWindowOpen(state, now)`,
`canPlayerBuzz(state, playerId, now)`, `findOutcome(state, playerId, buzzId)` and
`pressBuzzer(state, { playerId, windowId, buzzId }, now, config?) → { state, outcome, duplicate }`.
Check order: duplicate → rate limit → window exists → current id → locked → closed → too early → too
late → eligible → accept. Outcomes: `{ accepted: true, winnerId, reactionMs, … }` or
`{ accepted: false, reason, winnerId }` with reasons `NO_WINDOW | STALE_WINDOW | LOCKED | CLOSED |
TOO_EARLY | TOO_LATE | NOT_ELIGIBLE | RATE_LIMITED`. The idempotency ledger is keyed by
`(playerId, buzzId)`; rate-limited presses are not recorded (a retry may succeed later) and duplicates do
not consume the budget. The rate limit counts processed presses in a rolling `rateWindowMs` (1 s).

**Decision (eligible set):** window #1 includes every non-DJ player in the room when it opens
(connection is checked at buzz time, so a briefly disconnected player can buzz after reconnecting);
players who join later can buzz from the next window. The public `eligiblePlayerIds` lists only
connected ones. A resumed window (after pause/recovery) keeps its original eligible set.

## 6. DJ rotation (computed at TRACK_REVEAL)

Candidates: connected players. The current DJ may be chosen again only if they're the only candidate
(e.g. 2-player game: the other player is always preferred).

| Rule | Next DJ |
|---|---|
| `winner_takes_dj` (default) | Player with the most points this round (net of bonus/penalty, must be > 0). Tie → the one whose correct answer came earliest (earliest accepted buzz), then lower seat. Nobody scored → round-robin fallback. |
| `first_correct` | Player whose attempt first produced ≥ 1 correct criterion. None → round-robin fallback. |
| `round_robin` | Next connected player by seat order after the current DJ (the DJ's seat anchors the order even if they left). |
| `random` | Uniform among connected players except the current DJ. |

If the chosen player disconnects before the next round's TRACK_SELECTION ends, see §4.2 / §4.3.

## 7. Host & connection handling

- Host disconnected for `hostDisconnectGraceMs` → host migrates to the connected player with the lowest
  seat (only once a connected candidate exists). A returning ex-host does not automatically regain the
  role. Host can `TRANSFER_HOST` anytime (target must be connected).
- `PLAYER_LEAVE` / `KICK`: player removed (`PARTICIPANT_REMOVED` effect + `player_left` event); a
  leaving host is replaced immediately (lowest-seat connected player). If they were DJ mid-round, the
  round skips (`TRACK_REVEAL`, endReason `skipped`) — **Decision:** if no track was locked yet, another
  DJ (next connected seat) takes over the same round and TRACK_SELECTION restarts instead; if they were
  answering, their attempt is submitted empty; if they were the playback controller in demo mode, the
  controller reverts to the host. **Decision:** a skip caused by the DJ leaving or an empty submission
  caused by the answering player leaving ends a `PAUSED` overlay (the round moves on); a DJ replacement
  before a track is locked keeps the overlay.
- **Decision (demo controller):** the demo controller follows the host unless the host designated
  another participant (player or spectator). Host migration therefore moves a host-following
  controller too.
- Playback controller (demo: designated device; manual: the DJ) disconnects in PREPARING_PLAYBACK,
  COUNTDOWN or LISTENING → `RECOVERING` (`playback_controller_lost` / `dj_lost`): the buzz window
  closes, the clip position and remaining window time are kept. Reconnection resumes automatically
  (re-prepare → `ready` → COUNTDOWN → the same window continues). The host may switch the controller,
  `RESUME` (retry) or `SKIP_ROUND`. In manual mode, if the DJ stays away for `djDisconnectGraceMs`, the
  DJ is replaced and TRACK_SELECTION restarts (interrupted track excluded) — or, if somebody already
  buzzed this round, the round is revealed as `skipped`. A controller lost in any other phase is not a
  fault: on reconnection during BUZZ_LOCKED / ANSWERING / ANSWER_VALIDATION / PAUSED the clip is
  re-prepared in the background so the steal can resume audio.
- Players may join mid-game (score 0). They can buzz from the next buzz window.
- Spectators are tracked via `SPECTATOR_CONNECTION` (`spectatorCount` = connected spectators, limited
  to `MAX_SPECTATORS_PER_ROOM` connected; the public `spectators` list holds every known spectator id
  with its connection flag, so the host can pick one as the demo device). A spectator may be the demo controller; its display name in
  `playbackSetup.controller` is `''` (clients label it).
- When everyone has left → `ABORTED` + `ROOM_EMPTY` (+ `game_aborted` event).

## 8. PAUSED / RECOVERING / restart recovery

- `PAUSE` (host, any round phase; not in LOBBY / GAME_COMPLETE / already suspended): store
  `suspendedPhase` and the remaining time of the active deadline; emit `PLAYBACK pause` if playing.
  `RESUME` restores the phase with `deadline = now + remaining`; if the clip was playing, re-enter via
  COUNTDOWN then resume playback.
  **Decision (details):** pausing LISTENING/STEAL closes the buzz window and keeps its remaining time and
  the clip position; on resume a new window id is issued with the remaining time (reaction times exclude
  the paused time). COUNTDOWN restarts in full. PREPARING_PLAYBACK continues to COUNTDOWN if the clip
  became ready while paused, else the prepare is re-issued. If the controller lost the clip meanwhile
  (disconnect, controller change), resume goes through PREPARING_PLAYBACK first.
- `RECOVERING` is entered automatically on faults (§4.4, §4.5, §7). It resolves automatically when the
  fault clears, or by host `RESUME` (retry: re-prepare) / `SKIP_ROUND` (endReason `playback_failed` for
  playback faults). If the controller is still unreachable, RESUME lands in RECOVERING again.
- `RECOVER_AFTER_RESTART` (server restored a persisted snapshot): every participant is marked
  disconnected. If a round was in progress it is restarted from TRACK_SELECTION with the same DJ and
  round number (points already awarded are kept, the interrupted track is excluded, fresh suggestions
  are requested); the room sits in `RECOVERING` (`server_restart`) until the host sends `RESUME`.
  **Decision:** a round already at TRACK_REVEAL / ROUND_COMPLETE continues with that phase's full timer
  after RESUME; in LOBBY / GAME_COMPLETE only the connection flags change. Attempts of the interrupted
  round are dropped from the statistics (their points stay in the scores).
- Snapshots (`snapshot()` / `restoreRoomEngine`) are plain JSON with `schemaVersion: 1`; restore rejects
  other versions and malformed data.

## 9. Privacy invariants (tested)

- `getPublicState` never contains: track title/artist/year/ids/artwork, the clip window, suggestions,
  search results, answer text, pending reviews — until `round.reveal` is set at TRACK_REVEAL.
  (Verdicts per criterion and whether the year criterion is `closed` are public.)
- `getPrivateState(p)` contains DJ data only for the DJ, answer state only for the answering player,
  and `myAttempts` only for that player.
- Demo playback commands carry only an opaque synth spec; manual cue commands go only to the DJ.
  (The engine's `PLAYBACK prepare` effect contains the full track for the server's coordinator; it is
  never sent to clients as-is.)
- Public events never carry hidden track data or answer text.

## 10. Results & statistics (GAME_COMPLETE)

`computeGameResults` (scoring-engine): ranking (competition ranking), per-player stats (correct criteria,
attempted criteria, accuracy, fastest correct reaction, longest streak of consecutive rounds with ≥ 1
correct criterion, rounds won (= most round points), DJ rounds) and highlights. `PLAY_AGAIN` keeps
players and settings; `RETURN_TO_LOBBY` keeps players, resets scores. Emits `GAME_FINISHED` (results)
and `game_finished` (`winnerId` = the unique top scorer with a positive score, else `null`).
**Decision:** `END_GAME` mid-round records the interrupted round only if it already has a resolved
attempt. Rounds abandoned without a track are not recorded. Settings may be changed in LOBBY and
GAME_COMPLETE (before Play Again).
