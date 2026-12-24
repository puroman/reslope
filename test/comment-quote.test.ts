import { expect, it } from "vitest";
import { commentAnchorLabel, commentQuote, lastWords, timeAgo } from "@reslope/ui/comments/presentation";

it.each(["文", "👨‍👩‍👧‍👦", "a\u0308"])("counts displayed characters when clipping %s", symbol => {
  const full = symbol.repeat(30);
  expect(commentQuote(full)).toBe(full);
  expect(commentQuote(full + symbol)).toBe(full + "…");
});

it("collapses whitespace before measuring a quote", () => {
  expect(commentQuote("  north\n\t  west ")).toBe("north west");
});

it("names a place by its words, and never by the file unless nothing else is known", () => {
  const html = { schemaVersion: 1, kind: "html", filePath: "index.html", selector: "#a", viewport: { width: 1, height: 1 } } as const;
  const t = (text: string, values?: Record<string, string | number>) => text.replace("{page}", String(values?.page));
  expect(commentAnchorLabel({ schemaVersion: 1, kind: "document", filePath: "index.html" }, "All of its text", t)).toBe("Whole page");
  expect(commentAnchorLabel(html, "Saved words", t)).toBe("Saved words");
  expect(commentAnchorLabel({ ...html, quote: { exact: "Drawn by  a script" } }, null, t)).toBe("Drawn by a script");
  expect(commentAnchorLabel(html, null, t)).toBe("Part of the page");
  expect(commentAnchorLabel({ schemaVersion: 1, kind: "pdf", filePath: "a.pdf", page: 2, region: { kind: "point", point: { x: 0, y: 0 } } }, null, t)).toBe("Page 2");
});

it("says when in one way: how long ago for a month, then the day", () => {
  const now = Date.UTC(2026, 6, 15, 12), t = (text: string, values?: Record<string, string | number>) => text.replace("{n}", String(values?.n));
  const ago = (days: number, inside = false) => timeAgo(now - days * 86_400_000, t, "en", inside, now);
  expect(ago(0)).toBe("Just now");
  expect(ago(0, true)).toBe("just now");
  expect(ago(2 / 24)).toBe("2 hours ago");
  expect(ago(40)).toBe("Jun 5");
  expect(ago(400)).toMatch(/2025/);
});

it("shows the last words of a long passage from a whole word on", () => {
  expect(lastWords("A short heading")).toBeNull();
  expect(lastWords("word ".repeat(14).trim())).toBeNull();
  expect(lastWords(`The first sentence of a long paragraph goes here. ${"And more. ".repeat(20)}It ends with these very words.`)).toBe("… It ends with these very words.");
  expect(lastWords("長".repeat(60))).toBe("… " + "長".repeat(16));
  expect(lastWords("https://example.test/" + "a".repeat(200))).toBe("… " + "a".repeat(32));
});
