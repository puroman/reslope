import { expect, it } from "vitest";
import { commentAnchorLabel, commentQuote } from "@reslope/ui/comments/presentation";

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
