# @firstbeat/scoring-engine

Pure scoring rules, ranking and end-of-game statistics (`docs/GAME_STATE_MACHINE.md` §4.7 and §10).

## API

| Function | Purpose |
|---|---|
| `computeAward(input)` | Points for one answering attempt → `{ awarded, criterionPoints, speedBonus, penalty, total }` |
| `applyScoreDelta(current, delta)` | New score, never below 0 |
| `rankScores(scores)` | Standard competition ranking |
| `computeGameResults({ gameNumber, finishedAt, players, rounds })` | `GameResults` for GAME_COMPLETE |

## computeAward

- **Criteria.** A criterion is awarded only if its status is `open` and the attempt's verdict for it is
  `correct`. Already awarded or closed criteria are never awarded again. Points come from the criteria
  list. Only verdicts for `open` criteria count, both for awarding and for the penalty rule.
- **Speed bonus.** Given only when `settings.speedBonus.enabled`, `isFirstBuzzOfRound` is set and at
  least one criterion was awarded:
  `ceil(maxPoints × max(0, 1 − reactionMs / (clipDurationSec × 1000)))`.
  The value is computed as a single division, so exact fractions stay exact (5 × 0.8 = 4, not 5).
  Negative reaction times count as 0. A reaction at or after the end of the clip gives 0, and so does
  a non-finite one.
- **Penalty.** `wrongAnswerPenalty` (when > 0) applies once per attempt if at least one criterion was
  attempted (`correct` or `incorrect`) and none was correct. A fully empty submission is never
  penalized. A penalty and a bonus can't both apply.
- `total = criterionPoints + speedBonus − penalty`. It can be negative. Apply it with `applyScoreDelta`.

## rankScores

Standard competition ranking (1, 1, 3). The output is sorted by rank, then seat.

## computeGameResults

- `ranking` comes from `rankScores`. `stats` covers exactly the given `players`, in ranking order.
  Players with no activity get zeroed stats. `roundsPlayed` is the number of distinct round numbers.
- `correctAnswers` is the number of `correct` criterion verdicts.
- `attempts` is the number of attempted criteria (`correct` or `incorrect`).
- `accuracy` is `correctAnswers / attempts`, or `null` when there were no attempts.
- `fastestCorrectMs` is the minimum `reactionMs` over attempts with at least one correct criterion.
  Negative and non-finite values are ignored.
- `longestStreak` is the longest run of consecutive round numbers in which the player got at least one
  correct criterion. Any other round breaks the run: a miss, sitting out, being the DJ, or a gap in the
  round numbers.
- `roundsWon` counts the rounds where the player had the strictly highest positive `roundPoints`. All
  tied players get the round.
- `djRounds` counts the rounds where the player was the DJ.
- Records that share a round number are merged.
- **Highlights.** Each highlight goes to the player with the best value, and ties go to the lower seat.
  The highlights are `fastestCorrect` (lowest ms), `mostCorrect`, `longestStreak` and `bestAccuracy`.
  A highlight is `null` when nobody achieved anything (count, streak or accuracy of 0).
