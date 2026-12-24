import { expect, it } from "vitest";
import { commentAnchorLabel, commentQuote, lastWords } from "@reslope/ui/comments/presentation";

it.each(["文", "👨‍👩‍👧‍👦", "a\u0308"])("counts displayed characters when clipping %s", symbol => {
  const full = symbol.repeat(30);
  expect(commentQuote(full)).toBe(full);
  expect(commentQuote(full + symbol)).toBe(full + "…");
});

it("collapses whitespace before measuring a quote", () => {
  expect(commentQuote("  north\n\t  west ")).toBe("north west");
});

it.each([
  [null, ""], ["a".repeat(2000), " · " + "a".repeat(30) + "…"],
] as const)("labels a whole document with or without an excerpt, case %#", (excerpt, ending) => {
  const label = commentAnchorLabel({ schemaVersion: 1, kind: "document", filePath: "index.html" }, excerpt, key => key);
  expect(label).toBe("Comment on the whole file" + ending);
});

it("shows the last words of a long passage from a whole word on", () => {
  expect(lastWords("A short heading")).toBeNull();
  expect(lastWords("word ".repeat(14).trim())).toBeNull();
  expect(lastWords(`The first sentence of a long paragraph goes here. ${"And more. ".repeat(20)}It ends with these very words.`)).toBe("… It ends with these very words.");
  expect(lastWords("長".repeat(60))).toBe("… " + "長".repeat(16));
  expect(lastWords("https://example.test/" + "a".repeat(200))).toBe("… " + "a".repeat(32));
});
