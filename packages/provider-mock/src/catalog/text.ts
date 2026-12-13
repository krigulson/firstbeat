/** Text folding shared by catalog authoring and search. */

const SPECIAL_LETTERS: Record<string, string> = {
  ß: 'ss',
  ø: 'o',
  Ø: 'O',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  đ: 'd',
  Đ: 'D',
  ł: 'l',
  Ł: 'L',
  þ: 'th',
  Þ: 'Th',
  ı: 'i',
}

/** Removes combining marks (NFKD) and maps a few letters that do not decompose. */
export function foldToAscii(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[ßøØæÆœŒđĐłŁþÞı]/g, (ch) => SPECIAL_LETTERS[ch] ?? ch)
}

/** Lower-case, diacritics removed, '&' → 'and', apostrophes dropped, punctuation → spaces. */
export function normalizeSearchText(value: string): string {
  return foldToAscii(value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}
