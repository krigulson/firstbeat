# @firstbeat/answer-engine

Pure answer normalization, fuzzy matching and validation. There's no game state, no I/O and no clock.
The game engine calls `evaluateAnswer` in ANSWER_VALIDATION (see `docs/GAME_STATE_MACHINE.md` §4.7).

## API

| Function | Returns |
|---|---|
| `normalizeText(input)` | Canonical matching form, e.g. `"The Beatles"` → `"beatles"` |
| `matchTitle(input, key)` | `TextMatch`: `verdict` (`correct` / `close` / `incorrect`), `similarity` (0–1), `normalizedInput`, `matchedVariant` |
| `matchArtist(input, key)` | `TextMatch` (same shape) |
| `matchYear(input, year, tolerance)` | `{ verdict: 'correct' \| 'incorrect', parsedYear, delta }` |
| `evaluateAnswer(answer, key, { criteria, yearTolerance })` | `Partial<Record<CriterionId, CriterionEvaluation>>` |

`close` means the answer is ambiguous. In `automatic` validation mode the game engine rejects it. In
`dj_review` mode the DJ decides.

## Normalization

1. Apostrophes are dropped (`don't` / `don’t` / `don´t` → `dont`).
2. The text is lowercased, then Unicode NFKD is applied and combining marks are stripped
   (`õ ä ö ü š ž` → `o a o u s z`, `é` → `e`). Letters without a decomposition are mapped too
   (`ß` → `ss`, `æ` → `ae`, `ø` → `o`, `ł` → `l` …). Full-width characters fold to ASCII.
3. Trailing version info is stripped, repeatedly. This covers bracketed segments (`(Remastered 2011)`,
   `[Live]`, `(feat. X)`, `(2011)`) and spaced dash suffixes (`- Radio Edit`, `- 2009 Remaster`). A
   segment only counts as version info if it is just a year, or contains a version word such as remaster,
   live, edit, version, mix, remix, mono, feat, ft, featuring, with, acoustic, demo, instrumental, single,
   album, extended, original, deluxe, unplugged, from or soundtrack. Other brackets are kept
   (`(I Can't Get No) Satisfaction`). Stripping never leaves an empty string.
4. `&` and `+` become `and`, and periods are dropped (`R.E.M.` → `rem`). Every other non-letter,
   non-digit character becomes a space (punctuation, hyphens, emoji). Whitespace is collapsed.
5. The tokens `ja` (Estonian) and `n` (`Rock 'n' Roll`, `Guns N' Roses`) become `and`.
6. A leading `the ` / `a ` is stripped. Numbers are kept.

Matchers reject inputs longer than 512 characters outright. The protocol allows 120.

## Fuzzy matching (thresholds)

Comparisons use the **compact** form, which is the normalized text with spaces removed. Spacing
therefore never counts as an edit (`PohjaTallinn` = `Põhja-Tallinn`, `Jay Z` = `Jay-Z`). The distance
is Optimal String Alignment (Damerau-Levenshtein with adjacent transpositions), counted in code points.
`similarity = 1 − edits / max(length)`. A word-order-insensitive comparison (tokens sorted) also runs,
and the better of the two is used (`Padar Tanel` = `Tanel Padar`).

| Rule | Verdict |
|---|---|
| Identical compact or sorted-token form | `correct` (similarity 1) |
| Either side is purely numeric (`1999`) and they differ | `incorrect` |
| Either side ≤ **3** characters and they differ | never `correct` |
| At most the allowed typos for the longer length (below) and the same numbers | `correct` |
| similarity ≥ **0.70** | `close` — the DJ decides, or the other players vote at the reveal (D-024) |
| otherwise | `incorrect` |

Allowed typos (D-024, friendlier for a party game):

| Longer compact length | Typos still `correct` | Examples |
|---|---|---|
| ≤ 4 | 0 | `Halo` vs `Hola` → `close`; `Blur` vs `Blue` → `close` |
| 5–9 | 1 | `Quen` → Queen, `Adel` → Adele, `Hallo` → Halo, `Beyonse` |
| 10–15 | 2 | `Bohemian Rapsody` |
| ≥ 16 | 3 | `Bohmian Rapsdy` |

- Never more than 3 typos.
- Differing numbers (`98 Luftballons`, `Summer of 68`) are `close` at best.
- A featured artist or one member of a combined credit alone (`Jay-Z` for *Umbrella*, `Simon` for
  *Simon & Garfunkel*) is `close` at best, so it goes to the DJ or the players' vote.

The constants live in `MATCH_THRESHOLDS` (`src/similarity.ts`) and `TWO_DIGIT_YEAR_PIVOT` (`src/year.ts`).

## Titles

A title is accepted against `title`, against each `titleAliases` entry, and against variants derived from
them:
- the variant without any bracketed parts (`(I Can't Get No) Satisfaction` → `Satisfaction`)
- the variant without a spaced ` - subtitle`

Version info and a trailing unbracketed `feat. X` in the input are ignored.

## Artists

| Input | Verdict |
|---|---|
| Primary artist (`artists[0]`), including the plain and bracketed parts of `Laura (Laura Põldvere)` | `correct` |
| Any `artistAliases` entry | `correct` |
| The full credit (`Rihanna, Jay-Z`) | `correct` |
| Several artists (`Rihanna feat Jay-Z`, `Jay-Z and Rihanna`, `Rihanna x Jay-Z`), with the primary among them and every other name matching one of the key's artists | `correct` |
| Primary artist plus an unknown name (`Rihanna feat. Eminem`, hedging lists) | `close` |
| A featured artist alone (`artists[1..]`, or `feat. X` inside an entry) | `close` at best |
| One member of a combined primary credit (`Tanel Padar` of `Tanel Padar & The Sun`, `Simon`) of ≥ 5 characters | `close` at best |

Typed credits are split on `feat.`, `ft.`, `featuring`, `with`, `x`, `vs`, `&`, `+`, `and`, `ja`, `,`
and `/`. Names from the key that contain such words (`Lil Nas X`, `Simon & Garfunkel`) are kept intact.
Key entries are never split on `&` / `and`, because `Earth, Wind & Fire` is one artist. Only explicit
featuring markers split them.

## Year

`matchYear` accepts exactly one 4-digit number (`1985`, `(1985)`, `１９８５`). It also accepts a 2-digit
form (`85`, `'85`), expanded with a fixed pivot that never reads the clock: `00–29` → `2000–2029` and
`30–99` → `1930–1999`. Decades (`1980s`), ranges, several numbers and anything with letters give
`parsedYear: null`. `delta = parsedYear − year` (signed), and the answer is correct when
`|delta| ≤ tolerance`. A negative or non-finite tolerance counts as 0, and a fractional one is floored.
If the key's year is `null` the verdict is `incorrect`, but `parsedYear` is still reported.

## evaluateAnswer

- Only the listed criteria are evaluated, and duplicates are ignored.
- A missing or blank field is `attempted: false` with verdict `not_attempted`. Blank means whitespace
  or zero-width characters only. Punctuation-only or emoji-only text counts as an attempt.
- `expected` is the canonical title, the artists joined with `", "`, or the year (`''` if unknown).
  `submitted` is the trimmed input.
- The year is never `close`, and its similarity is 1 or 0.
