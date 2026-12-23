// @ts-expect-error jsdom ships without TypeScript declarations.
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("pins the workspace header at the overlay layer for its menus", () => {
  const layout = resolve("apps/web/src/workspace-layout.css");
  const { CSSStyleSheet } = new JSDOM().window;
  const sheet: CSSStyleSheet = new CSSStyleSheet();
  sheet.replaceSync(readFileSync(layout, "utf8"));

  const header = Array.from(sheet.cssRules)
    .filter((rule): rule is CSSStyleRule => "selectorText" in rule && rule.selectorText === ".site-header")
    .at(-1);
  expect(header?.style.getPropertyValue("position")).toBe("sticky");
  expect(header?.style.getPropertyValue("top")).toBe("0px");
  expect(header?.style.getPropertyValue("z-index")).toBe("var(--layer-overlay)");
  for (const key of ["position", "z-index"]) expect(header?.style.getPropertyPriority(key)).toBe("");
});
