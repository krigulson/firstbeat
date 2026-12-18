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
  the phase moves on when the server calls `tick(now)`. Runtimes call `tick(now)` when the timer for
  `nextDeadline()` fires; right before handling a command they pre-tick only deadlines **strictly
  before** `now` (`nextDeadline() < now`).
- **Deadline boundary (Decision).** A deadline at `T` is processed by `tick(T)` (`<= now`). Commands
  at exactly `T`: `SUBMIT_ANSWER` is still accepted (the check is `now > deadline` → `STALE`), a
  `BUZZ` is too late (windows are half-open `[opensAt, closesAt)`). The strict pre-tick above keeps
  an on-time answer from being replaced by the empty timeout submission.
- `nextDeadline()` may return a time in the past (e.g. a grace period that became actionable when a
  player reconnected): schedule the timer for "now".
- `tick(now)` processes every due deadline **at its own scheduled time**, cascading through phases,
  so a late tick yields exactly the same timeline as an on-time one — **but never earlier than the
  start of the current phase / suspension** (a grace deadline computed from an earlier disconnect is
  processed at the phase or resume start at the earliest, so it can never start a back-dated cascade).
- Atomicity: state-changing `handle()` / `tick()` calls work on a draft copy and commit only on
  success. A rejected command never changes observable state or the version; an unexpected internal
  failure returns `{ code: 'INTERNAL' }` (no message — internals are never exposed; the server logs
  the code) and leaves the state untouched. The version bumps on every committed change; commands
  that turn out to change nothing (duplicate buzz, unchanged latency / connection flag / provider
  status / controller, superseded playback report, unknown `SPECTATOR_LEAVE`, `tick()` with nothing
  due) do not bump it.
- Cost (security): no call serializes or compares the whole state. `BUZZ`, the only high-rate client
  command, is decided read-only on the committed state; only a winning buzz copies the state, and a
  refused press at most swaps the buzzer's bounded bookkeeping (§5). `tick()` copies the state only
  when a deadline is due.
- Successful `BUZZ` results carry `outcome.buzz = { accepted: true, winnerId }` (also for the
  idempotent retry of a winning buzz). Refused buzzes are errors (§3); `BUZZER_LOCKED` carries the
  winner of the referenced window as message `winner:<playerId>`.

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
| `TRACK_REVEAL` | Reveal track, attempts, points, next DJ; answer votes (D-024) | timer | `trackRevealMs` (≥ `answerVoteMs` while votes are open) |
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
2. **Permission** – host-only commands (`UPDATE_SETTINGS`, `UPDATE_LIVE_SETTINGS`, `KICK`, `KICK_SPECTATOR`, `TRANSFER_HOST`,
   `SET_PLAYBACK_CONTROLLER`, `START_GAME`, `PAUSE`, `RESUME`, `SKIP_ROUND`, `END_GAME`, `PLAY_AGAIN`,
   `RETURN_TO_LOBBY`) → `NOT_HOST`;
   DJ-only (`SELECT_TRACK`, `REVIEW_DECISION`) → `NOT_DJ`; `PLAYBACK_REPORT` only from the current
   controller → `NOT_PLAYBACK_CONTROLLER`.
3. **Round** – `roundNumber` must equal the current round (else `STALE`).
4. **Phase** – command valid in the current phase (else `INVALID_PHASE`).
5. **Eligibility** – e.g. buzzing (see §5) → `NOT_ELIGIBLE`.
6. **Idempotency / duplicates** – `commandId`, `reviewId` already processed → `DUPLICATE`; an
   `attemptId` already submitted → `ALREADY_SUBMITTED` (the code the protocol / web client expect).
   No state change. Re-sending the same buzz returns the same outcome.

A rejected command never changes state or bumps the version.

**Decisions / refinements.**
- For `BUZZ` and `SUBMIT_ANSWER`, an already processed `buzzId` / `attemptId` is recognised right after
  the membership check, so retries get the same answer even after the phase moved on: the winner's
  re-sent buzz returns `ok` (no effects, same `outcome.buzz`), a losing buzz returns its original
  error, a re-submitted answer returns `ALREADY_SUBMITTED`.
- Only presses for the **open window of an unsuspended LISTENING / STEAL** reach the buzzer's
  bookkeeping (bounded idempotency ledger + rate limit; not observable, no version bump). Every other
  press (PAUSED, RECOVERING, BUZZ_LOCKED, ANSWERING, …, stale windows outside a live window) is
  answered read-only from the window history and records nothing.
- **Request correlation (server replies).** `REQUEST_SUGGESTIONS` / `REQUEST_AUTO_TRACK` carry a
  unique `requestId` and the `gameNumber` (round numbers restart every game). `SET_SUGGESTIONS` with a
  `requestId` other than the round's latest suggestions request → `STALE` (without one, only the round
  number is checked). `SELECT_TRACK` with a `requestId` is the reply to `REQUEST_AUTO_TRACK` and must
  match the pending request, else `STALE` — this covers replies for an earlier round or an earlier
  game and a second reply to an already answered request. `SKIP_ROUND` with `by: 'system'` REQUIRES
  the matching `requestId` (else `STALE`). A `SELECT_TRACK` without `requestId` is the DJ's own pick.
- `SPECTATOR_LEAVE` of a player id → `INVALID_PAYLOAD`; of an unknown spectator → no-op (`ok`).
  `KICK_SPECTATOR` of an unknown spectator → `PLAYER_NOT_FOUND`.
- A restored engine refuses every command except `RECOVER_AFTER_RESTART` with `INVALID_PHASE`
  (message `RECOVERY_PENDING`) until that command ran (§8).
- `START_GAME` during a game → `GAME_IN_PROGRESS`. Start blockers map to errors: `NOT_ENOUGH_PLAYERS`
  → `NOT_ENOUGH_PLAYERS`; `PLAYBACK_CONTROLLER_MISSING` / `PLAYBACK_NOT_READY` / `PROVIDER_UNAVAILABLE`
  → `PROVIDER_UNAVAILABLE` (message = blocker). `PLAY_AGAIN` uses the same checks.
- `SKIP_ROUND` with `by: 'system'` (the server's answer to `REQUEST_AUTO_TRACK`) is accepted only while
  that automatic track is awaited and with its `requestId`; otherwise `STALE` (protects against a late
  skip hitting the next round or game).
- `KICK` of yourself → `INVALID_PAYLOAD`; `TRANSFER_HOST` to a disconnected player → `NOT_ELIGIBLE`
  (to yourself: no-op); `PLAYER_JOIN` with an existing id → `DUPLICATE`, beyond `MAX_PLAYERS_PER_ROOM`
  → `ROOM_FULL`; `SELECT_TRACK` of a track for which no enabled criterion can be scored (only `year`
  enabled and the year unknown) → `TRACK_NOT_AVAILABLE`.
- Buzzer outcomes map to errors as: locked → `BUZZER_LOCKED` (message `winner:<playerId>`; the winner is
  also `round.activeBuzz.playerId` in the public state); a stale window that **was won** →
  `BUZZER_LOCKED` with that window's winner (a late press learns who won the window it referenced); no
  window / stale window without a winner / closed / too early / too late → `BUZZER_CLOSED` (message =
  reason); ineligible → `NOT_ELIGIBLE`; spam → `RATE_LIMITED`.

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
Assigns `round.djId`, emits `dj_assigned`, emits `REQUEST_SUGGESTIONS` (`requestId`, `gameNumber`,
categories + played track ids of this game) so suggestions are ready when TRACK_SELECTION starts.
`previousRanks` is captured here. If the DJ chosen at the previous reveal is no longer connected (or
left), the next connected player in seat order after them takes the round — **skipping the previous
round's DJ** unless nobody else is connected (no two turns in a row, §6).

### 4.3 TRACK_SELECTION
- `SET_SUGGESTIONS` stores server-side `Track[]` (already played tracks and duplicates are dropped); the
  DJ's private state gets `TrackCandidate[]`. Accepted in DJ_SELECTION/TRACK_SELECTION (also while
  paused) until a track is locked, for the latest `REQUEST_SUGGESTIONS` only (`requestId`, §3).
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
  `REQUEST_AUTO_TRACK` carries `requestId` + `gameNumber`; the reply (`SELECT_TRACK` / system
  `SKIP_ROUND`) must echo the `requestId` (§3).
  **Decision (replies while suspended):** a matching reply that arrives while the room is PAUSED /
  RECOVERING is accepted and stored (the overlay stays; a second reply is `STALE`). It is applied when
  the suspension ends (RESUME): the track is locked (→ PREPARING_PLAYBACK) or the round is abandoned.
  A DJ replacement or skip in the meantime discards it.
- If the DJ is **disconnected** for `djDisconnectGraceMs` during TRACK_SELECTION, auto-select early
  (demo/spotify).
  **Decision (grace accounting):** the DJ grace counts only active, unsuspended time of the current
  segment: it starts at `max(dj.disconnectedAt, start of TRACK_SELECTION or of its last resume)`
  (`RECOVERING (dj_lost)`: `max(disconnectedAt, entry into RECOVERING)`; a host RESUME retry that lands
  in `dj_lost` again restarts it). Time PAUSED / RECOVERING never counts, so a resume never runs a
  back-dated DJ replacement / auto-pick / abandon cascade.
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
**Decision (unheard time):** whenever LISTENING / STEAL is frozen (start timeout, play error,
controller lost, pause) while the controller has **not confirmed** the current play/resume command
with `playing` (demo/spotify), nothing counts as heard: the clip resumes from the anchor's
`fromClipMs`, the whole window segment is kept and reaction times exclude it.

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
`SUBMIT_ANSWER` (only the answering player, matching `attemptId`, once; accepted up to and including
the deadline millisecond — see the boundary note at the top) or the deadline (treated as an empty
submission). Fields for criteria not offered are ignored (and dropped from the stored answer).
Evaluation uses `evaluateAnswer` (answer-engine):
- `correct` → correct; `incorrect` → incorrect; empty → not_attempted.
- `close`: `validationMode = automatic` → incorrect **for now**, and the criterion is remembered for a
  players' vote at the reveal (`voteCandidates`, §4.9). `dj_review` → a `PendingReview` is created for
  the DJ for each close criterion; ANSWER_VALIDATION waits up to `djReviewTimeoutMs`. `REVIEW_DECISION`
  accepts/rejects (final). Timeout, or a disconnected DJ → rejected for now and voted on at the reveal
  (D-024).
Then `computeAward` (scoring-engine) produces points; criteria judged correct become `awarded` to the
player (never re-awarded); the score is updated with `applyScoreDelta` (never below 0). Emit
`answer_result`. **Nothing is ever awarded to a player who is no longer in the room**: if the
answering player leaves / is kicked while the DJ review is pending, the pending reviews are closed as
rejected (`decidedBy: player_left`), the attempt resolves with 0 points and no awarded criteria, and
the criteria stay open for steals. The result is shown for `answerResultMs`, then the next phase is chosen per §2.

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
The song **plays on** (D-024): if the controller has the clip prepared and is connected, emit
`PLAYBACK play_on` (`fromClipMs` = current clip position, `atServerTime` = now, or now +
`playbackLeadMs` when it was paused) and mark the round's playback `playingOn`; otherwise `PLAYBACK
stop` as before. The song keeps playing through TRACK_REVEAL and ROUND_COMPLETE; when the next round
begins or the game completes, `PLAYBACK stop` with `fadeOut: true` ends it (~2 s fade). Build `RevealInfo` (track, clip, every resolved attempt's answer text + verdicts +
points, round points, `nextDjId` — `null` in the last round — and `endReason`). Add the track id to the
played list. Emit `round_revealed`. Then ROUND_COMPLETE shows the leaderboard (`previousRanks` = ranks
at the start of the round). Unfinished attempts of a skipped round are discarded.

**"Ütle valjusti" (D-024).** With `settings.answerStyle === 'aloud'` SUBMIT_ANSWER (any payload) or
the ANSWERING deadline resolves the attempt with every offered criterion `incorrect`, 0 points, and goes
straight to TRACK_REVEAL (`endReason: 'answered_aloud'`, no steal); each criterion becomes an `'aloud'`
vote (accepted only with more yes than no).

**Answer votes (D-024).** Only now — when everybody sees the answer anyway — the players may vote:
- every unreviewed near miss of a player still in the room opens a `'close'` vote;
- the answering player may dispute (`DISPUTE_ANSWER`) each criterion the game judged wrong, once
  (not a DJ's own decision) → a `'dispute'` vote.
Voters: connected players except the answerer (`VOTE_ANSWER`, changeable until decided). A vote is
decided when everyone eligible has voted, or at the TRACK_REVEAL deadline, which is extended to at least
`answerVoteMs` after the latest vote opened (pause / restart freeze it like any phase timer). `'close'`
is accepted unless more vote no (tie / silence = right); `'dispute'` only if more vote yes. Accepting
re-scores that attempt as if the criterion had been correct (points, speed bonus, penalty refund, score
via `applyScoreDelta`); an open criterion becomes `awarded` to the answerer, one stolen meanwhile stays
the stealer's (both keep the points). The reveal's attempts / round points, the recorded round and — for
`first_correct` / `winner_takes_dj` — `nextDjId` are updated; `answer_vote_result` is emitted. Votes
still open at the deadline are decided then and the result stays on screen 2.5 s before ROUND_COMPLETE.

## 5. Buzzer rules (buzzer-engine)

- A buzz must reference the **current open `windowId`**; otherwise `BUZZER_CLOSED` (`STALE` window).
- Buzzes received before `opensAt` → rejected (too early); at/after `closesAt` → rejected (too late). The
  engine closes the window on `tick` at `closesAt`.
- The **first eligible buzz processed** for an open window wins (server receive order; single-threaded,
  so atomic). Every later buzz in that window gets `{ accepted: false, winnerId }` (`BUZZER_LOCKED`).
- Duplicate `buzzId` (for the same window) → same outcome as the first time (idempotent), no state change.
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
`findOutcome(state, playerId, buzzId, windowId?)`, `windowWinner(state, windowId)`,
`evaluatePress(state, press, now)` (read-only arbitration: nothing recorded, no rate-limit accounting)
and `pressBuzzer(state, { playerId, windowId, buzzId }, now, config?) → { state, outcome, duplicate }`.
Check order: duplicate → rate limit → window exists → current id → locked → closed → too early → too
late → eligible → accept. Outcomes: `{ accepted: true, winnerId, reactionMs, … }` or
`{ accepted: false, reason, winnerId }` with reasons `NO_WINDOW | STALE_WINDOW | LOCKED | CLOSED |
TOO_EARLY | TOO_LATE | NOT_ELIGIBLE | RATE_LIMITED` (`STALE_WINDOW` carries the referenced window's
winner if it had one). Rate-limited presses are not recorded (a retry may succeed later) and duplicates
do not consume the budget. The rate limit counts processed presses in a rolling `rateWindowMs` (1 s),
including presses for stale windows.

**Bounded bookkeeping (security).** The idempotency ledger holds outcomes **for the current window
only** (`(playerId, buzzId)` → outcome, at most `LEDGER_LIMIT_PER_PLAYER` = 8 per player, oldest
evicted) and is cleared when a window opens; presses for any other window are never recorded.
Winners of the last `WINDOW_HISTORY_LIMIT` (32) windows are kept separately so a winner's retry stays
idempotent; `windowIds` (the reuse guard) is capped the same way. Re-arbitrating an evicted press gives
the same answer (eligibility is fixed per window, a locked window stays locked), so eviction is
invisible to clients. Junk presses therefore cannot grow the room state.

**Decision (eligible set):** window #1 includes every non-DJ player in the room when it opens
(connection is checked at buzz time, so a briefly disconnected player can buzz after reconnecting);
players who join later can buzz from the next window. The public `eligiblePlayerIds` lists only
connected ones. A resumed window (after pause/recovery) keeps its original eligible set.

## 6. DJ rotation (computed at TRACK_REVEAL)

Candidates: connected players. The current DJ may be chosen again only if they're the only candidate
(e.g. 2-player game: the other player is always preferred). The same holds for the fallback when the
chosen DJ is gone at the next DJ_SELECTION (§4.2).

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
  answering, their attempt is submitted empty; if their answer was awaiting a DJ review, the reviews
  are closed and nothing is awarded to them (§4.7); if they were the playback controller in demo
  mode, the controller reverts to the host. The `PARTICIPANT_REMOVED` effect carries
  `participantKind: 'player'`. **Decision:** a skip caused by the DJ leaving or an empty submission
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
  to `MAX_SPECTATORS_PER_ROOM` connected; the public `spectators` list holds the connected spectators,
  the designated demo controller and at most `MAX_DISCONNECTED_SPECTATORS` (4) most recently
  disconnected ones — older disconnected records are pruned so connect/leave cycles cannot accumulate
  records). A spectator may be the demo controller; its display name in `playbackSetup.controller` is
  `''` (clients label it).
- `SPECTATOR_LEAVE` (spectator session ended / revoked) removes the record; `KICK_SPECTATOR` (host)
  does the same. Both emit `PARTICIPANT_REMOVED` with `participantKind: 'spectator'` (reason `left` /
  `kicked`). If the spectator was the demo controller, the controller reverts to the host and the
  §7 controller-change rules apply (mid-clip: freeze and re-prepare on the host; during a playback
  fault: retry on the host; in answer phases: background re-prepare).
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
- `RECOVER_AFTER_RESTART` (server restored a persisted snapshot) **must be the first command** after
  `restoreRoomEngine()`. Until it ran, the restored engine is "awaiting recovery": `tick()` is a no-op,
  `nextDeadline()` is `null` and every other command is refused (`INVALID_PHASE`, message
  `RECOVERY_PENDING`) — so neither a stray tick nor a connection command can fast-forward through the
  downtime or resolve the interrupted round (e.g. auto-reject a pending DJ review) as a side effect.
  The command itself:
  - marks every participant disconnected as of `now`, directly (no disconnect side effects);
  - neutralizes every deadline that elapsed during the downtime: the round timer is frozen and
    re-armed in full, grace periods count from `now` (and the DJ grace only from the RESUME, §4.3),
    play-start / answer / review deadlines belong to the discarded round;
  - restarts a round in progress (before its reveal) from TRACK_SELECTION with the same DJ and round
    number (points already awarded are kept, the interrupted track is excluded, pending reviews and
    unfinished attempts are discarded, fresh suggestions are requested with a new `requestId` — replies
    to requests from before the restart are `STALE`); the room sits in `RECOVERING` (`server_restart`)
    until the host sends `RESUME`.
  **Decision:** a round already at TRACK_REVEAL / ROUND_COMPLETE continues with that phase's full timer
  after RESUME; in LOBBY / GAME_COMPLETE only the connection flags change. Attempts of the interrupted
  round are dropped from the statistics (their points stay in the scores). A restored `ABORTED` room is
  not gated (it answers `ROOM_CLOSED`).
- Snapshots (`snapshot()` / `restoreRoomEngine`) are plain JSON with `schemaVersion: 1`; restore rejects
  other versions and malformed data. Fields added later (request ids, the stored auto-track reply, the
  bounded buzzer ledger / winner history) are filled with defaults on restore; an old-format buzzer
  ledger is dropped (bookkeeping only).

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
GAME_COMPLETE (before Play Again). During a game the host may change only the timing with
`UPDATE_LIVE_SETTINGS` (clip length, answer time, DJ selection time, rounds — D-024): a running timer
keeps its deadline; the new values apply from the next clip lock-in / answer attempt / selection, and
`rounds` cannot go below the current round.

## Auto DJ (D-020)

With `settings.djMode === 'auto'` there is no DJ_SELECTION phase: START_GAME, the end of a round and
PLAY_AGAIN go straight to TRACK_SELECTION, which immediately emits REQUEST_AUTO_TRACK (deadline
`preparePlaybackTimeoutMs`). The server answers with SELECT_TRACK `by: AUTO_DJ_ID` (echoing the
requestId) or SKIP_ROUND `by: 'system'`. `round.djId === AUTO_DJ_ID`, which is no player, so every
player is eligible to buzz, nobody reviews close answers, and `reveal.nextDjId` is null. After a server
restart the round restarts in TRACK_SELECTION with a 1 s selection timer, so a song is picked as soon as
the host resumes.

