import data from "emoji-picker-react/src/data/emojis.json";
import emojiRegex from "emoji-regex";

const key = (emoji: string) => emoji.replaceAll("\ufe0f", "");
const picker = new Map<string, string>();
const entries: { u: string; v?: string[] }[] = Object.values(data.emojis).flat();
for (const { u, v = [] } of entries) {
  for (const sequence of [u, ...v]) {
    const glyph = String.fromCodePoint(...sequence.split("-").map(hex => Number("0x" + hex)));
    picker.set(key(glyph), glyph);
  }
}

export function canonicalCommentEmoji(value: string) {
  if (!value || value.length > 128 || /^\p{Emoji_Component}$/u.test(value)) return null;
  if (emojiRegex().exec(value)?.[0] !== value) return null;
  return picker.get(key(value)) ?? value;
}

export const isCommentEmoji = (value: string) => canonicalCommentEmoji(value) !== null;
