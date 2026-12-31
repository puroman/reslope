import { readFileSync } from "node:fs";
import { cn } from "@reslope/ui/cn";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

describe("Tailwind on the generated theme", () => {
  it("points every color utility at a token the generator writes", () => {
    const tokens = read("packages/ui/design/tokens.css");
    const colors = [...read("apps/web/src/tailwind.css").matchAll(/--color-([\w-]+): var\(--([\w-]+)\);/g)];
    expect(colors.length).toBeGreaterThan(20);
    for (const [, utility, token] of colors) {
      expect(token).toBe(utility);
      expect(tokens).toContain(`\n  --${token}: oklch(`);
    }
  });

  it("keeps the mapping out of the page", () => {
    expect(read("apps/web/src/tailwind.css")).toContain("@theme inline reference {");
  });
});

describe("cn", () => {
  it("joins conditional classes and lets the later utility win", () => {
    expect(cn("px-2 rounded-lg", false, { hidden: true }, "px-4")).toBe("rounded-lg hidden px-4");
  });
  it.each([["text", ["2xs", "note", "md", "title"]], ["rounded", ["box", "group"]]])("knows the steps of %s that tailwind.css adds", (utility, steps) => {
    const added = [...read("apps/web/src/tailwind.css").matchAll(utility === "text" ? /--text-([a-z0-9]+): /g : /--radius-([a-z]{3,}): /g)].map(([, step]) => step);
    expect(added).toEqual(steps);
    for (const step of steps) expect(cn(`text-foreground ${utility}-sm`, `${utility}-${step}`)).toBe(`text-foreground ${utility}-${step}`);
  });
});
