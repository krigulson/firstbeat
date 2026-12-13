/**
 * Text normalization for answer matching.
 *
 * Pipeline (see README.md "Normalization"):
 *  1. apostrophes are dropped ("don't" → "dont") — before Unicode decomposition, because NFKD turns
 *     the acute accent "´" into a space + combining mark
 *  2. lowercase, Unicode NFKD, strip combining marks (õ ä ö ü š ž → o a o u s z, é → e …) and fold the
 *     handful of letters NFKD does not decompose (ß → ss, æ → ae, ø → o, ł → l …)
 *  3. (optional) strip trailing version info: bracketed segments such as "(Remastered 2011)", "[Live]",
 *     "(feat. X)" and spaced dash suffixes such as "- Radio Edit", "- 2009 Remaster"
 *  4. "&" / "+" → "and"; periods are dropped ("R.E.M." → "rem"); every other non letter/digit
 *     (punctuation, symbols, emoji, hyphens) becomes a space; whitespace is collapsed
 *  5. the tokens "ja" (Estonian) and "n" ("Rock 'n' Roll", "Guns N' Roses") become "and"
 *  6. (optional) a leading "the " / "a " is stripped (only when something follows)
 *
 * Numbers are kept as-is.
 */

/** Inputs are capped (in code points) before any processing — a cheap guard against huge strings. */
export const MAX_INPUT_CODE_POINTS = 512

/** Letters that Unicode NFKD does not decompose into base letter + combining mark (applied lowercase). */
const SPECIAL_LETTERS: Readonly<Record<string, string>> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ł: 'l',
  ı: 'i',
  ħ: 'h',
  ŧ: 't',
  ŋ: 'n',
  ĸ: 'k',
  ſ: 's',
}
const SPECIAL_LETTER_RE = /[ßæœøđðþłıħŧŋĸſ]/g

/** Apostrophe-like characters: removed so that "don't" / "don’t" / "don´t" all become "dont". */
const APOSTROPHES_RE = /['’‘`´ʼʻ′]/g

/**
 * Words that mark a bracketed segment or dash suffix as version / credit information rather than part
 * of the actual title. Matched as whole words on folded (lowercase, diacritic-free) text.
 */
const VERSION_WORDS = [
  'remaster',
  'remastered',
  'remasterd',
  'remastering',
  'live',
  'edit',
  'version',
  'versioon',
  'mix',
  'remix',
  'mixed',
  'mono',
  'stereo',
  'feat',
  'ft',
  'featuring',
  'with',
  'acoustic',
  'demo',
  'instrumental',
  'single',
  'album',
  'extended',
  'original',
  'bonus',
  'deluxe',
  'explicit',
  'clean',
  'unplugged',
  'rerecorded',
  'recorded',
  'anniversary',
  'edition',
  'from',
  'soundtrack',
  'ost',
  'karaoke',
  'session',
  'sessions',
  'reissue',
] as const

const VERSION_INFO_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${VERSION_WORDS.join('|')})(?![\p{L}\p{N}])`,
  'u',
)
/** A segment that is only a year, e.g. "(2011)" or "- 1999". */
const YEAR_ONLY_RE = /^\s*(?:19|20)\d{2}\s*$/

/** Trailing bracketed segment: "(…)", "[…]" or "{…}" without nested brackets. */
const TRAILING_BRACKET_RE = /\s*[([{]([^()[\]{}]*)[)\]}]\s*$/u
/** Trailing spaced dash suffix: " - …", " – …", " — …" (the dash must follow whitespace). */
const TRAILING_DASH_RE = /\s[-–—]\s*([^-–—]*)$/u

export interface NormalizeOptions {
  /** Strip trailing version info such as "(Remastered 2011)" or "- Radio Edit". Default true. */
  stripVersionInfo?: boolean
  /** Strip a leading "the " / "a ". Default true. */
  stripLeadingArticle?: boolean
}

/** Truncates to MAX_INPUT_CODE_POINTS code points. */
export function capInput(input: string): string {
  if (input.length <= MAX_INPUT_CODE_POINTS) return input
  return Array.from(input).slice(0, MAX_INPUT_CODE_POINTS).join('')
}

/**
 * Lowercase + diacritic folding only (punctuation is kept). Exported for the internal matchers, which
 * need to look at brackets and separators before they are removed.
 */
export function foldText(input: string): string {
  return capInput(input)
    .replace(APOSTROPHES_RE, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(SPECIAL_LETTER_RE, (ch) => SPECIAL_LETTERS[ch] ?? ch)
}

/** True if a bracket / dash segment's content is version or credit information. */
export function isVersionInfo(segment: string): boolean {
  return YEAR_ONLY_RE.test(segment) || VERSION_INFO_RE.test(segment)
}

/**
 * Repeatedly strips trailing version-info segments from folded text. Never strips everything: if a
 * removal would leave nothing (e.g. the whole input is "(Live)"), the text is kept.
 */
export function stripTrailingVersionInfo(folded: string): string {
  let text = folded
  for (;;) {
    const bracket = TRAILING_BRACKET_RE.exec(text)
    if (bracket && isVersionInfo(bracket[1] ?? '')) {
      const rest = text.slice(0, bracket.index)
      if (hasWordChars(rest)) {
        text = rest
        continue
      }
    }
    const dash = TRAILING_DASH_RE.exec(text)
    if (dash && isVersionInfo(dash[1] ?? '')) {
      const rest = text.slice(0, dash.index)
      if (hasWordChars(rest)) {
        text = rest
        continue
      }
    }
    return text
  }
}

function hasWordChars(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text)
}

/** Tokens that are read as "and" for matching purposes. */
const AND_ALIASES: ReadonlySet<string> = new Set(['ja', 'n'])
const LEADING_ARTICLES: ReadonlySet<string> = new Set(['the', 'a'])

/** Turns folded text into normalized tokens (steps 4–6 of the pipeline). */
export function tokenizeFolded(folded: string, stripLeadingArticle: boolean): string[] {
  const spaced = folded
    .replace(/[&+]/g, ' and ')
    .replace(/\./g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  if (spaced === '') return []
  const tokens = spaced.split(' ').map((t) => (AND_ALIASES.has(t) ? 'and' : t))
  if (stripLeadingArticle && tokens.length > 1 && LEADING_ARTICLES.has(tokens[0] ?? '')) {
    tokens.shift()
  }
  return tokens
}

/** Normalization with options; `normalizeText` is this with every option enabled. */
export function normalizeWith(input: string, options: NormalizeOptions = {}): string {
  const { stripVersionInfo = true, stripLeadingArticle = true } = options
  let folded = foldText(input)
  if (stripVersionInfo) folded = stripTrailingVersionInfo(folded)
  return tokenizeFolded(folded, stripLeadingArticle).join(' ')
}

/**
 * Canonical normalization used for answer matching, e.g.
 * `normalizeText("The Beatles")` → `"beatles"`,
 * `normalizeText("Don't Stop Me Now (Remastered 2011)")` → `"dont stop me now"`,
 * `normalizeText("Tanel Padar & The Sun")` → `"tanel padar and the sun"`,
 * `normalizeText("Põhja-Tallinn")` → `"pohja tallinn"`.
 */
export function normalizeText(input: string): string {
  return normalizeWith(input)
}
