import { expect, it } from "vitest";
import catalog from "emoji-picker-react/src/data/emojis.json";
import { canonicalCommentEmoji as canonical, isCommentEmoji as allowed } from "@/lib/comments/emoji";

it.each(["", "hello", "👍👍", "a👍", "👍a", " 👍", "👍\n", "<img>", "🇨", "1", "🏻", "🦰", "👍".repeat(100)])(
  "refuses incomplete or compound reaction input %j", input => {
    expect(canonical(input)).toBeNull();
    expect(allowed(input)).toBe(false);
  });

it.each(["👍", "🦦", "👍🏽", "👩🏽‍💻", "👨‍👩‍👧‍👦", "🇨🇳", "1️⃣", "🏳️‍🌈", "❤️", "🫩"])(
  "preserves a single reaction %s across repeated saves", input => {
    expect(allowed(input)).toBe(true);
    expect(canonical(canonical(input)!)).toBe(canonical(input));
  });

it.each([["❤", "❤️"], ["#⃣", "#️⃣"], ["©", "©️"]])("groups presentation variants of %s together", (glyph, displayed) => {
  expect(canonical(glyph)).toBeTruthy();
  expect(canonical(displayed)).toBe(canonical(glyph));
});

it("supports the full picker including every tone choice", () => {
  const choices = Object.values(catalog.emojis).flat().flatMap(item => [item.u, ...("v" in item ? item.v ?? [] : [])]);
  const rejected = choices.filter(code => !allowed(String.fromCodePoint(...code.split("-").map(unit => parseInt(unit, 16)))));
  expect(rejected).toEqual([]);
});
