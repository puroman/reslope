import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { safeEqual, sha256hex } from "@/lib/crypto";

const unicode = "秘密 ☃ token";
it.each([
  ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
  ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  [unicode, createHash("sha256").update(unicode).digest("hex")],
])("preserves the stored digest format for %j", (text, expected) => {
  const digest = sha256hex(text);
  expect(digest).toBe(expected);
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
});

it("produces repeatable, case-sensitive digests", () => {
  expect(sha256hex("same")).toBe(sha256hex("same"));
  expect(sha256hex("same")).not.toBe(sha256hex("Same"));
});

it.each([
  ["", "", true],
  ["token-1", "token-1", true],
  ["秘密", "秘密", true],
  ["aaaa", "aaab", false],
  ["short", "much longer", false],
  ["", "x", false],
  ["é", "e", false],
] as const)("safeEqual(%j, %j) returns %s", (left, right, expected) => {
  expect(safeEqual(left, right)).toBe(expected);
});
