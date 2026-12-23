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

  it("keeps the mapping out of the page, where the old --color-accent is the brand color", () => {
    expect(read("apps/web/src/tailwind.css")).toContain("@theme inline reference {");
  });
});

describe("cn", () => {
  it("joins conditional classes and lets the later utility win", () => {
    expect(cn("px-2 rounded-lg", false, { hidden: true }, "px-4")).toBe("rounded-lg hidden px-4");
  });
  it("treats text-2xs as a size, not a color", () => {
    expect(cn("text-foreground text-sm", "text-2xs")).toBe("text-foreground text-2xs");
  });
});
