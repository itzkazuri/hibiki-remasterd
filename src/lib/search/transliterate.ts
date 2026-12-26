import { pinyin } from "pinyin-pro";
import { toRomaji } from "wanakana";

/**
 * Script-to-Latin transliteration for search cross-matching. Native scripts
 * are still indexed separately, so a failure to transliterate a character only
 * affects romanized queries and never native-language queries.
 */

const CYRILLIC_STANDARD: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "yo",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
  // Ukrainian, Belarusian, Serbian, Macedonian, and Turkic Cyrillic letters.
  є: "ye",
  і: "i",
  ї: "yi",
  ґ: "g",
  ў: "u",
  ђ: "dj",
  ј: "j",
  љ: "lj",
  њ: "nj",
  ћ: "c",
  џ: "dz",
  ѕ: "dz",
  ѓ: "gj",
  ќ: "kj",
  ә: "a",
  ғ: "gh",
  қ: "q",
  ң: "ng",
  ө: "o",
  ұ: "u",
  ү: "u",
  һ: "h",
  җ: "zh",
  ѣ: "ye",
  ѳ: "f",
  ѵ: "i",
};

const CYRILLIC_ALTERNATE: Record<string, string> = {
  ...CYRILLIC_STANDARD,
  ё: "e",
  й: "i",
  х: "h",
  ц: "c",
  щ: "sch",
  ы: "i",
  э: "e",
  ю: "iu",
  я: "ia",
  є: "ie",
  ї: "i",
  ў: "w",
  ћ: "ch",
  ғ: "g",
  җ: "j",
};

const GREEK_STANDARD: Record<string, string> = {
  α: "a",
  β: "v",
  γ: "g",
  δ: "d",
  ε: "e",
  ζ: "z",
  η: "i",
  θ: "th",
  ι: "i",
  κ: "k",
  λ: "l",
  μ: "m",
  ν: "n",
  ξ: "x",
  ο: "o",
  π: "p",
  ρ: "r",
  σ: "s",
  ς: "s",
  τ: "t",
  υ: "y",
  φ: "f",
  χ: "ch",
  ψ: "ps",
  ω: "o",
};

const GREEK_ALTERNATE: Record<string, string> = {
  ...GREEK_STANDARD,
  β: "b",
  η: "e",
  υ: "i",
  χ: "h",
};

const HANGUL_INITIALS = [
  "g",
  "kk",
  "n",
  "d",
  "tt",
  "r",
  "m",
  "b",
  "pp",
  "s",
  "ss",
  "",
  "j",
  "jj",
  "ch",
  "k",
  "t",
  "p",
  "h",
] as const;

const HANGUL_VOWELS = [
  "a",
  "ae",
  "ya",
  "yae",
  "eo",
  "e",
  "yeo",
  "ye",
  "o",
  "wa",
  "wae",
  "oe",
  "yo",
  "u",
  "wo",
  "we",
  "wi",
  "yu",
  "eu",
  "ui",
  "i",
] as const;

const HANGUL_FINALS = [
  "",
  "k",
  "k",
  "k",
  "n",
  "n",
  "n",
  "t",
  "l",
  "k",
  "m",
  "l",
  "l",
  "l",
  "l",
  "l",
  "m",
  "p",
  "p",
  "t",
  "t",
  "ng",
  "t",
  "t",
  "k",
  "t",
  "p",
  "t",
] as const;

const HANGUL_JAMO: Record<string, string> = {
  ㄱ: "g",
  ㄲ: "kk",
  ㄳ: "gs",
  ㄴ: "n",
  ㄵ: "nj",
  ㄶ: "nh",
  ㄷ: "d",
  ㄸ: "tt",
  ㄹ: "r",
  ㄺ: "lg",
  ㄻ: "lm",
  ㄼ: "lb",
  ㄽ: "ls",
  ㄾ: "lt",
  ㄿ: "lp",
  ㅀ: "lh",
  ㅁ: "m",
  ㅂ: "b",
  ㅃ: "pp",
  ㅄ: "bs",
  ㅅ: "s",
  ㅆ: "ss",
  ㅇ: "ng",
  ㅈ: "j",
  ㅉ: "jj",
  ㅊ: "ch",
  ㅋ: "k",
  ㅌ: "t",
  ㅍ: "p",
  ㅎ: "h",
  ㅏ: "a",
  ㅐ: "ae",
  ㅑ: "ya",
  ㅒ: "yae",
  ㅓ: "eo",
  ㅔ: "e",
  ㅕ: "yeo",
  ㅖ: "ye",
  ㅗ: "o",
  ㅘ: "wa",
  ㅙ: "wae",
  ㅚ: "oe",
  ㅛ: "yo",
  ㅜ: "u",
  ㅝ: "wo",
  ㅞ: "we",
  ㅟ: "wi",
  ㅠ: "yu",
  ㅡ: "eu",
  ㅢ: "ui",
  ㅣ: "i",
};

const KANA_PATTERN = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/;
const HAN_PATTERN = /\p{Script=Han}/u;

function isCyrillic(char: string) {
  return /\p{Script=Cyrillic}/u.test(char);
}

function isGreek(char: string) {
  return /\p{Script=Greek}/u.test(char);
}

function romanizeHangul(text: string) {
  if (!HANGUL_PATTERN.test(text)) return text;
  let output = "";
  for (const char of text) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint >= 0xac00 && codePoint <= 0xd7a3) {
      const index = codePoint - 0xac00;
      const initial = Math.floor(index / 588);
      const vowel = Math.floor((index % 588) / 28);
      const final = index % 28;
      output +=
        HANGUL_INITIALS[initial] +
        HANGUL_VOWELS[vowel] +
        HANGUL_FINALS[final];
      continue;
    }
    output += HANGUL_JAMO[char] ?? char;
  }
  return output;
}

function stripGreekMarks(char: string) {
  const decomposed = char.normalize("NFD");
  return decomposed.replace(/[\u0300-\u036f]/g, "").charAt(0) || char;
}

function prepareCjkText(normalized: string) {
  if (KANA_PATTERN.test(normalized)) {
    // Treat mixed kana/Han metadata as Japanese. Wanakana converts only kana,
    // leaving Han characters intact rather than giving them Chinese readings.
    return toRomaji(normalized);
  }
  if (HAN_PATTERN.test(normalized)) {
    return pinyin(normalized, {
      toneType: "none",
      type: "array",
      nonZh: "consecutive",
    }).join(" ");
  }
  return normalized;
}

const CYRILLIC_VOWELS = new Set([
  "а",
  "е",
  "ё",
  "и",
  "о",
  "у",
  "ы",
  "э",
  "ю",
  "я",
  "ь",
  "ъ",
]);

function mapScripts(
  source: string,
  variant: "standard" | "alternate",
) {
  const cyrillic =
    variant === "alternate" ? CYRILLIC_ALTERNATE : CYRILLIC_STANDARD;
  const greek = variant === "alternate" ? GREEK_ALTERNATE : GREEK_STANDARD;

  const chars = Array.from(source);
  let output = "";
  let previous = "";
  for (const char of chars) {
    if (
      variant === "alternate" &&
      char === "е" &&
      (previous === "" || !/\p{L}|\p{N}/u.test(previous) || CYRILLIC_VOWELS.has(previous))
    ) {
      output += "ye";
    } else if (char in cyrillic) {
      output += cyrillic[char];
    } else if (isCyrillic(char)) {
      // Keep unknown Cyrillic letters rather than silently dropping them.
      output += char;
    } else if (isGreek(char)) {
      const base = stripGreekMarks(char);
      output += greek[base] ?? base;
    } else if (HANGUL_JAMO[char] !== undefined) {
      output += HANGUL_JAMO[char];
    } else {
      output += char;
    }
    previous = char;
  }
  return romanizeHangul(output);
}

const SCRIPT_TRANSLITERATION_PATTERN =
  /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\u3130-\u318f]/u;
const HANGUL_PATTERN = /[\uac00-\ud7a3\u3130-\u318f]/u;

/**
 * Returns one or two romanized variants of the input (for example both
 * `tolstoy` and `tolstoi` for a Russian name). Native-script characters that
 * have no reliable transliteration are preserved unchanged.
 */
export function romanizeSearchVariants(value: string) {
  if (!value) return [];
  const normalized = value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .toLowerCase();
  if (!SCRIPT_TRANSLITERATION_PATTERN.test(normalized)) return [normalized];
  const prepared = prepareCjkText(normalized);
  const standard = mapScripts(prepared, "standard");
  const alternate = mapScripts(prepared, "alternate");
  return alternate === standard ? [standard] : [standard, alternate];
}
