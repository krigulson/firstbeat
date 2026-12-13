/**
 * Title and artist matching against an AnswerKey (see README.md for the rules).
 */
import type { AnswerKey, MatchVerdict, TextMatch } from './index'
import {
  MAX_INPUT_CODE_POINTS,
  foldText,
  normalizeWith,
  stripTrailingVersionInfo,
  tokenizeFolded,
} from './normalize'
import {
  compareForms,
  formsFromTokens,
  isBetter,
  type Comparison,
  type TextForms,
} from './similarity'

interface Variant {
  /** Human-readable accepted value (canonical, alias or derived). */
  display: string
  forms: TextForms
}

const NO_MATCH: Comparison = { verdict: 'incorrect', similarity: 0 }

/** "(…)", "[…]" or "{…}" anywhere, without nested brackets. */
const BRACKET_SEGMENT_RE = /\s*[([{]([^()[\]{}]*)[)\]}]\s*/gu
/** A spaced dash suffix " - …" (key side only: "Title - Subtitle" also accepts "Title"). */
const DASH_SUFFIX_RE = /\s[-–—]\s.*$/u
/** Unbracketed trailing featuring credit typed into a title field: "Umbrella feat. Jay-Z". */
const TRAILING_FEAT_RE = /\s(?:feat|ft|featuring)(?:[.\s]).*$/u

function isBlank(text: string): boolean {
  return !/[\p{L}\p{N}]/u.test(text)
}

/** Removes every bracketed segment (repeatedly, so nested brackets are handled too). */
function removeBrackets(text: string): string {
  let current = text
  for (;;) {
    const next = current.replace(BRACKET_SEGMENT_RE, ' ').replace(/\s+/g, ' ').trim()
    if (next === current) return next
    current = next
  }
}

/** Contents of the bracketed segments of `text` (outermost level of a non-nested scan). */
function bracketContents(text: string): string[] {
  return [...text.matchAll(BRACKET_SEGMENT_RE)]
    .map((m) => (m[1] ?? '').trim())
    .filter((s) => !isBlank(s))
}

/** Collects variants, de-duplicated by compact form (first insertion wins). */
class VariantList<T extends Variant> {
  readonly items: T[] = []
  private readonly seen = new Set<string>()

  add(item: T): void {
    if (item.forms.compact === '' || this.seen.has(item.forms.compact)) return
    this.seen.add(item.forms.compact)
    this.items.push(item)
  }
}

/** Forms with and without the leading article ("A-ha" must match both "ha" and "aha"). */
function formsOf(text: string, stripVersionInfo: boolean): TextForms[] {
  let folded = foldText(text)
  if (stripVersionInfo) folded = stripTrailingVersionInfo(folded)
  const stripped = formsFromTokens(tokenizeFolded(folded, true))
  const unstripped = formsFromTokens(tokenizeFolded(folded, false))
  return stripped.compact === unstripped.compact ? [stripped] : [stripped, unstripped]
}

// ───────────────────────────────── titles ─────────────────────────────────

function titleVariants(key: AnswerKey): Variant[] {
  const list = new VariantList<Variant>()
  const addDisplay = (display: string): void => {
    const trimmed = display.trim()
    if (isBlank(trimmed)) return
    for (const forms of formsOf(trimmed, true)) list.add({ display: trimmed, forms })
  }
  for (const source of [key.title, ...key.titleAliases]) {
    const trimmed = source.trim()
    addDisplay(trimmed)
    // "(I Can't Get No) Satisfaction" → "Satisfaction"; "Kõik on hästi (Everything Is Fine)" → "Kõik on hästi"
    const withoutBrackets = removeBrackets(trimmed)
    addDisplay(withoutBrackets)
    // "Title - Subtitle" → "Title"
    addDisplay(withoutBrackets.replace(DASH_SUFFIX_RE, ''))
  }
  return list.items
}

function titleInputForms(input: string): TextForms[] {
  const folded = stripTrailingVersionInfo(foldText(input))
  const candidates = [folded]
  const withoutFeat = folded.replace(TRAILING_FEAT_RE, '')
  if (withoutFeat !== folded && !isBlank(withoutFeat)) candidates.push(withoutFeat)
  return candidates.map((text) => formsFromTokens(tokenizeFolded(text, true)))
}

/**
 * Matches a typed title against the key's title, its aliases and derived variants (without
 * bracketed parts, without a " - subtitle"). Version info like "(Remastered 2011)" is ignored on
 * both sides, as is a trailing "feat. X" in the input.
 */
export function matchTitle(input: string, key: AnswerKey): TextMatch {
  const normalizedInput = normalizeWith(input)
  if (normalizedInput === '') return emptyMatch()
  if (isOversized(input)) return toTextMatch(NO_MATCH, normalizedInput, null)
  const inputs = titleInputForms(input)
  let best: Comparison = NO_MATCH
  let bestVariant: string | null = null
  for (const variant of titleVariants(key)) {
    for (const forms of inputs) {
      const result = compareForms(forms, variant.forms)
      if (isBetter(result, best)) {
        best = result
        bestVariant = variant.display
      }
    }
  }
  return toTextMatch(best, normalizedInput, bestVariant)
}

// ───────────────────────────────── artists ─────────────────────────────────

/**
 * primary – the primary artist (artists[0]) or a variant of it: accepted alone
 * alias    – an artistAliases entry: accepted alone
 * credit   – the full credit (all artists): accepted
 * featured – a featured artist (artists[1..] or "feat. X" inside an entry): 'close' at best alone
 * partial  – one member of a combined primary credit ("Tanel Padar" of "Tanel Padar & The Sun"):
 *            'close' at best alone
 */
type UnitKind = 'primary' | 'alias' | 'credit' | 'featured' | 'partial'

interface ArtistUnit extends Variant {
  kind: UnitKind
  /** Unstripped tokens, used to protect multi-word names that contain separator words. */
  tokens: readonly string[]
}

const ACCEPTED_ALONE: ReadonlySet<UnitKind> = new Set(['primary', 'alias', 'credit'])

/** Words that separate artists in a typed credit (after normalization: "&", "+", "ja", "n" → "and"). */
const SEPARATOR_TOKENS: ReadonlySet<string> = new Set([
  'and',
  'feat',
  'ft',
  'featuring',
  'with',
  'x',
  'vs',
  'versus',
])

/** Featuring markers inside a credit string. */
const FEAT_MARKER_RE = /^\s*(?:feat\.?|ft\.?|featuring|with)\s+/iu
const UNBRACKETED_FEAT_RE = /\s(?:feat\.?|ft\.?|featuring)\s/iu
/** Separators inside a combined credit ("Earth, Wind & Fire", "Simon & Garfunkel", "A x B"). */
const GROUP_SEPARATOR_RE = /\s*(?:[,;/&+]|\s(?:and|ja|x|vs\.?|versus|with)\s)\s*/iu
/** Members of a combined primary credit shorter than this (compact) are never offered as 'close'. */
const PARTIAL_MIN_LENGTH = 5

/** Splits "Rihanna feat. Jay-Z" / "Rihanna (feat. Jay-Z)" into the main credit and featured names. */
function splitFeaturing(entry: string): { main: string; featured: string[] } {
  const featured: string[] = []
  let main = entry.replace(BRACKET_SEGMENT_RE, (segment, content: string) => {
    if (FEAT_MARKER_RE.test(content)) {
      featured.push(...splitGroup(content.replace(FEAT_MARKER_RE, '')))
      return ' '
    }
    return segment
  })
  const unbracketed = UNBRACKETED_FEAT_RE.exec(main)
  if (unbracketed) {
    featured.push(...splitGroup(main.slice(unbracketed.index + unbracketed[0].length)))
    main = main.slice(0, unbracketed.index)
  }
  return { main: main.replace(/\s+/g, ' ').trim(), featured }
}

function splitGroup(text: string): string[] {
  return text
    .split(GROUP_SEPARATOR_RE)
    .map((s) => s.trim())
    .filter((s) => !isBlank(s))
}

/** "Laura (Laura Põldvere)" → ["Laura (Laura Põldvere)", "Laura", "Laura Põldvere"]. */
function bracketVariants(text: string): string[] {
  return [text, removeBrackets(text), ...bracketContents(text)].filter((s) => !isBlank(s))
}

function artistUnits(key: AnswerKey): ArtistUnit[] {
  const list = new VariantList<ArtistUnit>()
  const add = (display: string, kind: UnitKind): void => {
    const trimmed = display.trim()
    if (isBlank(trimmed)) return
    const tokens = tokenizeFolded(foldText(trimmed), false)
    for (const forms of formsOf(trimmed, false)) list.add({ display: trimmed, kind, forms, tokens })
  }

  const [primaryEntry, ...otherEntries] = key.artists
  const featuredNames: string[] = []
  const partialNames: string[] = []
  if (primaryEntry !== undefined) {
    const { main, featured } = splitFeaturing(primaryEntry)
    for (const v of bracketVariants(main)) add(v, 'primary')
    featuredNames.push(...featured)
    const members = splitGroup(removeBrackets(main))
    if (members.length > 1) partialNames.push(...members)
  }
  for (const alias of key.artistAliases) {
    for (const v of bracketVariants(alias)) add(v, 'alias')
  }
  if (key.artists.length > 0) add(key.artists.join(', '), 'credit')
  for (const entry of otherEntries) {
    const { main, featured } = splitFeaturing(entry)
    featuredNames.push(main, ...featured)
  }
  for (const name of featuredNames) {
    for (const v of bracketVariants(name)) add(v, 'featured')
  }
  for (const name of partialNames) {
    const forms = formsOf(name, false)[0]
    if (forms && [...forms.compact].length >= PARTIAL_MIN_LENGTH) add(name, 'partial')
  }
  return list.items
}

/** 'featured' / 'partial' units can only ever produce 'close'. */
function demote(result: Comparison, kind: UnitKind): Comparison {
  if (ACCEPTED_ALONE.has(kind)) return result
  return result.verdict === 'correct'
    ? { verdict: 'close', similarity: result.similarity }
    : NO_MATCH
}

interface UnitMatch {
  result: Comparison
  unit: ArtistUnit | null
}

function bestUnit(
  forms: TextForms,
  units: readonly ArtistUnit[],
  options: { onlyAcceptedAlone?: boolean; demoted: boolean },
): UnitMatch {
  let best: UnitMatch = { result: NO_MATCH, unit: null }
  for (const unit of units) {
    if (options.onlyAcceptedAlone && !ACCEPTED_ALONE.has(unit.kind)) continue
    const raw = compareForms(forms, unit.forms)
    const result = options.demoted ? demote(raw, unit.kind) : raw
    if (isBetter(result, best.result)) best = { result, unit }
  }
  return best
}

/**
 * Splits a typed credit into artist parts on separator words, keeping multi-word names from the key
 * that contain separator words ("Lil Nas X", "Simon & Garfunkel") intact.
 */
function splitTypedCredit(input: string, units: readonly ArtistUnit[]): TextForms[] {
  const folded = foldText(input).replace(/[,;/|()[\]{}]/g, ' and ')
  const tokens = tokenizeFolded(folded, false)
  const blockOf = new Array<number>(tokens.length).fill(-1)
  const protectedSequences = units
    .map((u) => u.tokens)
    .filter((seq) => seq.length > 1 && seq.some((t) => SEPARATOR_TOKENS.has(t)))
    .sort((a, b) => b.length - a.length)
  let blockId = 0
  for (const seq of protectedSequences) {
    for (let i = 0; i + seq.length <= tokens.length; i++) {
      const free = seq.every((t, k) => tokens[i + k] === t && blockOf[i + k] === -1)
      if (!free) continue
      for (let k = 0; k < seq.length; k++) blockOf[i + k] = blockId
      blockId++
      i += seq.length - 1
    }
  }

  const parts: string[][] = []
  let run: string[] = []
  const flush = (): void => {
    if (run.length > 0) parts.push(run)
    run = []
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? ''
    const block = blockOf[i] ?? -1
    if (block !== -1) {
      flush()
      const blockTokens: string[] = []
      while (i < tokens.length && blockOf[i] === block) blockTokens.push(tokens[i++] ?? '')
      i--
      parts.push(blockTokens)
    } else if (SEPARATOR_TOKENS.has(token)) {
      flush()
    } else {
      run.push(token)
    }
  }
  flush()
  return parts.map((partTokens) => formsFromTokens(stripArticle(partTokens)))
}

function stripArticle(tokens: string[]): string[] {
  const first = tokens[0]
  return tokens.length > 1 && (first === 'the' || first === 'a') ? tokens.slice(1) : tokens
}

/**
 * Multi-artist input ("Rihanna feat Jay-Z", "Jay-Z and Rihanna"): correct when one part is the
 * primary artist (or an alias / the full credit) and every other part matches some artist of the key
 * at least 'close'. Unknown extra names make it 'close' at best (DJ decides; no free hedging).
 */
function matchTypedCredit(input: string, units: readonly ArtistUnit[]): UnitMatch {
  const parts = splitTypedCredit(input, units)
  const [only] = parts
  // A single part left after dropping dangling separators ("Rihanna &", "feat. Jay-Z") is judged
  // like a whole input.
  if (parts.length === 1 && only) return bestUnit(only, units, { demoted: true })
  if (parts.length < 2) return { result: NO_MATCH, unit: null }
  let primary: UnitMatch = { result: NO_MATCH, unit: null }
  let known = 0
  let minKnownSimilarity = 1
  for (const part of parts) {
    const accepted = bestUnit(part, units, { onlyAcceptedAlone: true, demoted: false })
    if (isBetter(accepted.result, primary.result)) primary = accepted
    const any = bestUnit(part, units, { demoted: false })
    if (any.result.verdict !== 'incorrect') {
      known++
      minKnownSimilarity = Math.min(minKnownSimilarity, any.result.similarity)
    }
  }
  const unknown = parts.length - known
  if (primary.result.verdict === 'correct' && unknown === 0) {
    return { result: { verdict: 'correct', similarity: minKnownSimilarity }, unit: primary.unit }
  }
  if (
    primary.result.verdict === 'correct' ||
    (primary.result.verdict === 'close' && unknown === 0)
  ) {
    const similarity = (primary.result.similarity * known) / parts.length
    return { result: { verdict: 'close', similarity }, unit: primary.unit }
  }
  return { result: NO_MATCH, unit: null }
}

/**
 * Matches a typed artist against the key. Accepted alone: the primary artist (artists[0]) and its
 * bracket variants, any artistAliases entry, and the full credit. A featured artist alone, or one
 * member of a combined primary credit, is 'close' at best.
 */
export function matchArtist(input: string, key: AnswerKey): TextMatch {
  const normalizedInput = normalizeWith(input, { stripVersionInfo: false })
  if (normalizedInput === '') return emptyMatch()
  if (isOversized(input)) return toTextMatch(NO_MATCH, normalizedInput, null)
  const units = artistUnits(key)
  const inputForms = formsOf(input, false)[0] ?? formsFromTokens([])
  let best = bestUnit(inputForms, units, { demoted: true })
  if (best.result.verdict !== 'correct') {
    const credit = matchTypedCredit(input, units)
    if (isBetter(credit.result, best.result)) best = credit
  }
  return toTextMatch(best.result, normalizedInput, best.unit?.display ?? null)
}

// ───────────────────────────────── helpers ─────────────────────────────────

/**
 * Inputs longer than the normalization cap are never a legitimate answer (the protocol allows 120
 * characters); they are rejected outright rather than truncated, so trailing text cannot be hidden.
 */
function isOversized(input: string): boolean {
  return input.length > MAX_INPUT_CODE_POINTS
}

function emptyMatch(): TextMatch {
  return { verdict: 'incorrect', similarity: 0, normalizedInput: '', matchedVariant: null }
}

function toTextMatch(best: Comparison, normalizedInput: string, variant: string | null): TextMatch {
  const verdict: MatchVerdict = best.verdict
  return {
    verdict,
    similarity: roundSimilarity(best.similarity),
    normalizedInput,
    matchedVariant: verdict === 'incorrect' ? null : variant,
  }
}

/** Rounded to 4 decimals so values are stable for display and logs. */
function roundSimilarity(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000
}
