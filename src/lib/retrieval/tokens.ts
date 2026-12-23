import type { SearchToken } from "@/lib/metadata-model";

/** How much of one version's tokens a PostgreSQL search vector can hold. */
export const TSVECTOR_BUDGET_BYTES = 1_000_000;

const WORD = /[\p{L}\p{N}_]+/gu;
/** Text in a script without spaces, which is captured, or in one with them. */
const PIECE = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+)|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const SINGLE_CHARACTER = /^z[0-9a-f]{5}$/;

const codePoint = (char: string) => char.codePointAt(0)!.toString(16);
// A fixed width keeps a prefix match on one character from running into the next.
const unspaced = (chars: string[]) => "z" + chars.map(char => codePoint(char).padStart(5, "0")).join("");

function word(text: string): string {
  const ascii = text.replace(/[^a-z0-9]/g, unit => "x" + codePoint(unit));
  // A real word that looks like a single-character token has its first letter spelled out.
  return SINGLE_CHARACTER.test(ascii) ? "x" + codePoint("z") + ascii.slice(1) : ascii;
}

/**
 * Splits text into plain ASCII tokens that every search backend stores unchanged. Chinese, Japanese
 * and Korean have no spaces to split on, so each pair of neighbouring characters is one token.
 */
export function tokenize(text: string, { maxWordChars = Infinity } = {}): string[] {
  const tokens: string[] = [];
  const folded = text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
  for (const [run] of folded.matchAll(WORD)) {
    for (const [piece, joined] of run.matchAll(PIECE)) {
      const chars = [...piece];
      if (!joined) {
        if (chars.length <= maxWordChars) tokens.push(word(piece));
      } else if (chars.length === 1) tokens.push(unspaced(chars));
      else for (let i = 1; i < chars.length; i++) tokens.push(unspaced([chars[i - 1], chars[i]]));
    }
  }
  return tokens;
}

/** A lone character also matches the pairs it starts. */
export function queryTokens(query: string): SearchToken[] {
  return [...new Set(tokenize(query))].map(text => ({ text, prefix: SINGLE_CHARACTER.test(text) }));
}

/** Cuts text to at most `max` UTF-16 units without leaving half of a surrogate pair. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = max > 0 ? text.charCodeAt(max - 1) : 0;
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}
