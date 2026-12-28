import { expect, it } from "vitest";
import { canonicalCommentEmoji } from "@/lib/comments/emoji";
import { findEmoji } from "../apps/mobile/src/emoji";

it("offers in the phone app only the emoji that the server takes, each once and written as the server does", () => {
  const all = findEmoji("").flatMap(({ emoji }) => emoji);
  expect(all).toHaveLength(1870);
  expect(new Set(all).size).toBe(all.length);
  expect(all.filter(emoji => canonicalCommentEmoji(emoji) !== emoji)).toEqual([]);
});
