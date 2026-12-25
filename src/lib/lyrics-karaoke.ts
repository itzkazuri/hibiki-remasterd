// Display-only word timing for karaoke lyrics. Enhanced LRC word tags are used
// when present; line-synced lyrics fall back to smooth per-word interpolation.
import type { LyricsLine } from "@/lib/lyrics-core";

export type KaraokeWord = {
  /** Token text, preserving adjacent whitespace. */
  text: string;
  /** Start time in seconds. */
  start: number;
  /** End time in seconds. */
  end: number;
};

type TextToken = {
  text: string;
  weight: number;
};

const CJK_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const TOKEN_PATTERN =
  /(\s+)|([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])|([^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+)/gu;

/** Rough sung duration of a line, used only when no word timing is supplied. */
export function estimateLineDuration(text: string): number {
  let seconds = 0.35;
  for (const char of text) {
    if (/\s/u.test(char)) continue;
    if (CJK_CHARACTER.test(char)) {
      seconds += 0.28;
    } else if (/[\p{L}\p{N}]/u.test(char)) {
      seconds += 0.16;
    } else {
      seconds += 0.08;
    }
  }
  return Math.min(12, Math.max(0.8, seconds));
}

function tokenWeight(text: string): number {
  let count = 0;
  for (const char of text) {
    if (/[\p{L}\p{N}]/u.test(char)) count += 1;
  }
  return Math.max(1, count);
}

function tokenize(text: string): TextToken[] {
  const tokens: TextToken[] = [];
  let leading = "";
  for (const match of text.matchAll(TOKEN_PATTERN)) {
    const chunk = match[0];
    if (match[1]) {
      if (tokens.length > 0) {
        tokens[tokens.length - 1].text += chunk;
      } else {
        leading += chunk;
      }
      continue;
    }
    const tokenText = tokens.length === 0 && leading ? `${leading}${chunk}` : chunk;
    leading = "";
    tokens.push({ text: tokenText, weight: tokenWeight(chunk) });
  }
  if (leading && tokens.length > 0) {
    tokens[tokens.length - 1].text += leading;
  }
  return tokens;
}

function distribute(tokens: TextToken[], start: number, end: number): KaraokeWord[] {
  if (tokens.length === 0) return [];
  const safeStart = Math.max(0, start);
  const safeEnd = safeStart + Math.max(0.08, end - safeStart);
  const totalWeight = tokens.reduce((sum, token) => sum + token.weight, 0);
  let elapsedWeight = 0;
  return tokens.map((token) => {
    const wordStart = safeStart + ((safeEnd - safeStart) * elapsedWeight) / totalWeight;
    elapsedWeight += token.weight;
    const wordEnd = safeStart + ((safeEnd - safeStart) * elapsedWeight) / totalWeight;
    return { text: token.text, start: wordStart, end: wordEnd };
  });
}

/**
 * Builds timed display tokens for one synced line. Timing never mutates the
 * stored lyrics, so old cached entries without `words` still work.
 */
export function resolveLineWords(
  line: LyricsLine,
  nextLineTime: number | undefined,
  duration: number,
): KaraokeWord[] {
  const lineStart = Math.max(0, line.time);
  const naturalEnd = lineStart + estimateLineDuration(line.text);
  const hardEnd = Math.min(
    typeof nextLineTime === "number" && nextLineTime > lineStart
      ? nextLineTime
      : Number.POSITIVE_INFINITY,
    Number.isFinite(duration) && duration > lineStart
      ? duration
      : Number.POSITIVE_INFINITY,
  );

  const chunks = line.words?.filter((word) => word.text.trim().length > 0) ?? [];
  if (chunks.length === 0) {
    return distribute(tokenize(line.text), lineStart, Math.min(naturalEnd, hardEnd));
  }

  const result: KaraokeWord[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    const chunkStart = Math.max(0, chunk.time);
    const following = chunks[index + 1];
    const nextChunkStart =
      following && following.time > chunkStart ? following.time : hardEnd;
    const naturalChunkEnd = chunkStart + estimateLineDuration(chunk.text);
    let chunkEnd = Math.min(naturalChunkEnd, nextChunkStart);
    if (!Number.isFinite(chunkEnd) || chunkEnd <= chunkStart) {
      chunkEnd = chunkStart + Math.max(0.15, estimateLineDuration(chunk.text));
    }
    result.push(...distribute(tokenize(chunk.text), chunkStart, chunkEnd));
  }
  return result;
}
