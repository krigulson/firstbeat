# FIRSTBEAT — Game State Machine

> Status: **specification + implementation reference**. The implementation lives in
> `packages/game-engine` (facade contract: `packages/game-engine/src/contract.ts`).
> Timing constants live in `packages/shared/src/constants.ts` (`TIMING`).

The Game Engine is a pure, synchronous, server-authoritative state machine for **one room**.
It never reads the wall clock, never performs I/O, and never trusts client-provided timestamps,
scores or roles. The server feeds it authenticated commands plus `now`, and calls `tick(now)` when
`nextDeadline()` is reached.

## 1. Phases

| Phase | Purpose | Ends when | Timer |
|---|---|---|---|
| `LOBBY` | Players gather, host configures settings | Host `START_GAME` | none |
| `DJ_SELECTION` | Announce the round's DJ (animation) | timer | `djAnnounceMs` |
| `TRACK_SELECTION` | DJ picks a track; others wait | DJ `SELECT_TRACK`, or deadline → auto-select | `trackSelectionTimeSec` |
| `PREPARING_PLAYBACK` | Playback controller cues the clip | controller reports `ready` | `preparePlaybackTimeoutMs` (manual: `prepareManualTimeoutMs`) |
| `COUNTDOWN` | Synchronized 3 → 2 → 1 | timer; then `play` is issued | `countdownMs` |
| `LISTENING` | Clip plays; buzzer open | accepted `BUZZ`, or buzz window closes | clip + `buzzGraceAfterClipMs` |
| `BUZZ_LOCKED` | "X buzzed!" moment; playback paused | timer | `buzzLockedMs` |
| `ANSWERING` | Winner types answers | `SUBMIT_ANSWER`, or deadline (= empty submission) | `answerTimeSec` |
| `ANSWER_VALIDATION` | Evaluate; optional DJ review; show result | review done + result shown | `djReviewTimeoutMs` / `answerResultMs` |
| `STEAL` | Buzzer reopens for remaining criteria; playback resumes | accepted `BUZZ`, or window closes | `max(remainingClip + buzzGrace, stealMinWindowMs)` |
| `TRACK_REVEAL` | Reveal track, attempts, points, next DJ | timer (or host `CONTINUE`-like skip later) | `trackRevealMs` |
| `ROUND_COMPLETE` | Leaderboard with rank changes | timer | `roundCompleteMs` |
| `GAME_COMPLETE` | Podium, stats; Play Again / Return to Lobby | host action | none |
| `PAUSED` | Host paused; all timers frozen | host `RESUME` | none |
| `RECOVERING` | Automatic suspension after a fault | condition cleared or host action | none |
| `ABORTED` | Room closed / everyone left | terminal | none |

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
any in-game phase ──PAUSE──▶ PAUSED ──RESUME──▶ previous phase (remaining time restored)
any in-game phase ──fault──▶ RECOVERING ──cleared / host RESUME / SKIP_ROUND──▶ safe phase
any in-game phase ──END_GAME──▶ GAME_COMPLETE (results over rounds played so far)
any phase ──SKIP_ROUND (host, in-game)──▶ TRACK_REVEAL (skipped) or DJ_SELECTION if no track yet
any phase ──last player leaves──▶ ABORTED (effect ROOM_EMPTY)
```

Every transition not listed is invalid and returns `INVALID_PHASE`. The implementation must
encode the allowed transitions in an explicit table and assert against it (tests cover the table).

## 3. Command validation (every command)

Each command is checked, in order, for:

1. **Membership** – `by` / `playerId` exists in the room (else `PLAYER_NOT_FOUND`/`UNAUTHORIZED`).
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

## 4. Round lifecycle details

### 4.1 Starting
`START_GAME` requires `canStart.ok`: ≥ `MIN_PLAYERS_TO_START` connected players, a connected
playback controller where the mode needs one (demo: a designated participant/spectator; manual: the DJ;
spotify: provider status `ready`). Scores reset to 0, `gameNumber` increments, round 1 begins.
The **first DJ is chosen uniformly at random** among connected players.

### 4.2 DJ_SELECTION
Assigns `round.djId`, emits `dj_assigned`, emits `REQUEST_SUGGESTIONS` (categories + played track ids
of this game) so suggestions are ready when TRACK_SELECTION starts.

### 4.3 TRACK_SELECTION
- `SET_SUGGESTIONS` stores server-side `Track[]`; the DJ's private state gets `TrackCandidate[]`.
- `SELECT_TRACK` (DJ): the track must not be in the played list (`TRACK_ALREADY_PLAYED`).
  The engine picks the clip with `selectClipWindow` (music-intelligence) using the track duration,
  `clipDurationSec`, `randomClipStart` and the injected rng. Criteria for the round are the enabled
  criteria; **`year` is `closed` for the round if the track's `originalYear` is null** (cannot be scored).
- Deadline: auto-select a random eligible track from the stored suggestions (`autoSelected = true`). If
  there are none, emit `REQUEST_AUTO_TRACK`; if the server cannot provide one it sends `SKIP_ROUND`.
- If the DJ is **disconnected** for `djDisconnectGraceMs` during TRACK_SELECTION, auto-select early.
- Manual playback mode requires the DJ to operate playback: if the DJ is disconnected when the round
  needs playback, reassign the DJ (round-robin among connected players) and restart TRACK_SELECTION.

### 4.4 PREPARING_PLAYBACK
Emits `PLAYBACK prepare` to the controller (demo: designated participant; manual: the DJ;
spotify: `server`). Waits for a `PLAYBACK_REPORT` with `status: 'ready'` and the matching `commandId`.
- Timeout or `error` report → `RECOVERING` (`playback_error`); host may `RESUME` (retry prepare),
  `SKIP_ROUND`, or change the controller.

### 4.5 COUNTDOWN → LISTENING
At COUNTDOWN start the engine emits `PLAYBACK play` with `atServerTime = countdownEnd`
(the device schedules the start; manual DJs are told "PLAY NOW" at that moment).
When the countdown ends the engine enters LISTENING and opens buzz window #1:
`opensAt = countdownEnd`, `closesAt = countdownEnd + clipDurationMs + buzzGraceAfterClipMs`.
The controller must report `playing` within `playbackStartTimeoutMs`, otherwise → `RECOVERING`
(`playback_error`). Public `playback.positionMs/updatedAt` lets clients render clip progress.

The **buzzer never opens before LISTENING begins and the prepare `ready` report was received**.

### 4.6 Buzzing (see §5) → BUZZ_LOCKED → ANSWERING
On the accepted buzz: close the window, emit `buzz_accepted`, emit `PLAYBACK pause`, record the clip
position at the buzz (`now - playStartedAt + fromClipMs`, clamped to the clip). After `buzzLockedMs`,
ANSWERING starts with a new `attemptId` and `deadline = now + answerTimeSec`. The answering player's
private state lists the criteria still `open` that they may answer (with `rebuzzAfterWrong`, excluding
criteria they already answered wrong).

### 4.7 ANSWERING → ANSWER_VALIDATION
`SUBMIT_ANSWER` (only the answering player, matching `attemptId`, once) or the deadline (treated as an
empty submission). Fields for criteria not offered are ignored. Evaluation uses
`evaluateAnswer` (answer-engine):
- `correct` → correct; `incorrect` → incorrect; empty → not_attempted.
- `close`: `validationMode = automatic` → incorrect. `dj_review` → a `PendingReview` is created for the
  DJ for each close criterion; ANSWER_VALIDATION waits up to `djReviewTimeoutMs`. `REVIEW_DECISION`
  accepts/rejects; timeout → reject (conservative). If the DJ is disconnected, reject immediately.
Then `computeAward` (scoring-engine) produces points; criteria judged correct become `awarded` to the
player; the score is updated with `applyScoreDelta` (never below 0). Emit `answer_result`. The result
is shown for `answerResultMs`, then the next phase is chosen per §2.

### 4.8 STEAL
Opens a new buzz window for criteria still open. Eligible: connected, not the DJ, and either never
buzzed this round, or (`rebuzzAfterWrong`) has at least one open criterion they have not answered wrong.
Playback resumes (`PLAYBACK resume`, `atServerTime = now + playbackLeadMs`, `fromClipMs` = position at
pause) if clip time remains. Window = `max(remainingClipMs + buzzGraceAfterClipMs, stealMinWindowMs)`.
Emit `steal_opened`. If nobody is eligible, skip directly to TRACK_REVEAL.

### 4.9 TRACK_REVEAL → ROUND_COMPLETE
Emit `PLAYBACK stop`. Build `RevealInfo` (track, clip, every attempt's answer text + verdicts + points,
round points, `nextDjId`, `endReason`). Add the track id to the played list. Emit `round_revealed`.
Then ROUND_COMPLETE shows the leaderboard (`previousRanks` = ranks at the start of the round).

## 5. Buzzer rules (buzzer-engine)

- A buzz must reference the **current open `windowId`**; otherwise `BUZZER_CLOSED` (`STALE` window).
- Buzzes received before `opensAt` → rejected (too early); after `closesAt` → rejected (too late). The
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

## 6. DJ rotation (computed at TRACK_REVEAL)

Candidates: connected players. The current DJ may be chosen again only if they're the only candidate
(e.g. 2-player game: the other player is always preferred).

| Rule | Next DJ |
|---|---|
| `winner_takes_dj` (default) | Player with the most points this round (net of bonus/penalty, must be > 0). Tie → the one whose correct answer came earliest (earliest accepted buzz). Nobody scored → round-robin fallback. |
| `first_correct` | Player whose attempt first produced ≥ 1 correct criterion. None → round-robin fallback. |
| `round_robin` | Next connected player by seat order after the current DJ. |
| `random` | Uniform among connected players except the current DJ. |

If the chosen player disconnects before the next round's TRACK_SELECTION ends, see §4.3.

## 7. Host & connection handling

- Host disconnected for `hostDisconnectGraceMs` → host migrates to the connected player with the lowest
  seat. A returning ex-host does not automatically regain the role. Host can `TRANSFER_HOST` anytime.
- `PLAYER_LEAVE` / `KICK`: player removed; if they were DJ mid-round, the round skips (endReason
  `skipped`); if they were answering, their attempt is submitted empty; if they were the playback
  controller in demo mode, the controller reverts to the host.
- Demo-mode playback controller disconnects mid-round → `RECOVERING` (`playback_controller_lost`);
  reconnection (+ ready report) resumes automatically; host may switch controller or skip.
- Players may join mid-game (score 0). They can buzz from the next buzz window.
- When everyone has left → `ABORTED` + `ROOM_EMPTY`.

## 8. PAUSED / RECOVERING / restart recovery

- `PAUSE` (host, any in-game phase except GAME_COMPLETE): store `suspendedPhase` and the remaining time
  of the active deadline; emit `PLAYBACK pause` if playing. `RESUME` restores the phase with
  `deadline = now + remaining`; if the clip was playing, re-enter via COUNTDOWN then resume playback.
- `RECOVERING` is entered automatically on faults (§4.4, §4.5, §7). It resolves automatically when the
  fault clears, or by host `RESUME` (retry) / `SKIP_ROUND`.
- `RECOVER_AFTER_RESTART` (server restored a persisted snapshot): if a round was in progress it is
  restarted from TRACK_SELECTION with the same DJ and round number (points already awarded are kept,
  the interrupted track is excluded); the room sits in `RECOVERING` (`server_restart`) until the host
  sends `RESUME`.

## 9. Privacy invariants (tested)

- `getPublicState` never contains: track title/artist/year/ids/artwork, suggestions, search results,
  answer text, pending reviews — until `round.reveal` is set at TRACK_REVEAL.
- `getPrivateState(p)` contains DJ data only for the DJ, answer state only for the answering player,
  and `myAttempts` only for that player.
- Demo playback commands carry only an opaque synth spec; manual cue commands go only to the DJ.

## 10. Results & statistics (GAME_COMPLETE)

`computeGameResults` (scoring-engine): ranking (competition ranking), per-player stats (correct criteria,
attempted criteria, accuracy, fastest correct reaction, longest streak of consecutive rounds with ≥ 1
correct criterion, rounds won (= most round points), DJ rounds) and highlights. `PLAY_AGAIN` keeps
players and settings; `RETURN_TO_LOBBY` keeps players, resets scores.
