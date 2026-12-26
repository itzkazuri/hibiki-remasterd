/**
 * Unicode-aware text normalization shared by search, sorting, and grouping.
 * This module stays dependency-free so lightweight consumers such as the
 * lyrics worker can import it without pulling in transliteration tables.
 */

const SPECIAL_LATIN_FOLDS: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  ł: "l",
  đ: "d",
  ð: "d",
  þ: "th",
  ı: "i",
  ħ: "h",
  ŋ: "n",
  ŧ: "t",
  ƒ: "f",
  ĳ: "ij",
  ĸ: "k",
  ŉ: "n",
};

const COMBINING_MARKS =
  /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;
const FORMAT_CHARS = /\p{Cf}/gu;
const PUNCTUATION_AND_SYMBOLS = /[^\p{L}\p{N}]+/gu;

/**
 * Case-, diacritic-, width-, and punctuation-insensitive normal form.
 * Letters from every script are preserved; separators become single spaces.
 */
export function foldSearchText(value: string) {
  if (!value) return "";
  let text = value.normalize("NFKD").replace(COMBINING_MARKS, "");
  // Recompose scripts such as Hangul after decomposition, then fold case.
  text = text
    .normalize("NFC")
    .replace(FORMAT_CHARS, "")
    .toLowerCase();

  let folded = "";
  for (const char of text) {
    folded += SPECIAL_LATIN_FOLDS[char] ?? char;
  }
  return folded.replace(PUNCTUATION_AND_SYMBOLS, " ").trim();
}

/** Folded text with all separators removed, e.g. `nod-krai` -> `nodkrai`. */
export function compactSearchText(value: string) {
  return foldSearchText(value).replaceAll(" ", "");
}

/**
 * Produces a loose Latin form so common romanization variants converge.
 * Both the query and the indexed metadata pass through this function.
 */
export function loosenLatinText(value: string) {
  const loose = value
    .replace(/shch|sch/g, "sh")
    .replace(/kh/g, "h")
    .replace(/ts/g, "c")
    .replace(/zh/g, "z")
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/y/g, "i")
    // Long vowels and doubled consonants are frequent spelling variations.
    .replace(/([aeiou])\1+/g, "$1")
    .replace(/([bcdfghjklmnpqrstvwxz])\1+/g, "$1");
  return loose.replace(/\s+/g, " ").trim();
}
