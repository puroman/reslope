import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const stylesheet = readFileSync("packages/ui/editor/editor.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = Array.from(stylesheet.matchAll(/^([^\n{}]+)\s*\{([^{}]*)\}/gm), ([, selector, body]) =>
  ({ selector: selector.trim(), body: body.trim() }));

it.each([
  [".editor-bar", "display: grid"],
  [".editor-bar", "grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr)"],
  [".editor-bar > .ve-mode", "grid-column: 2;"],
  [".editor-bar-right", "grid-column: 3;"],
])("places %s using %s", (selector, declaration) => {
  const matching = rules.filter(rule => rule.selector === selector);
  expect(matching.some(rule => selector === ".editor-bar" ? rule.body.includes(declaration) : rule.body.startsWith(declaration))).toBe(true);
});

it("keeps the footer and removes the redundant frame bar", () => {
  expect(rules.map(rule => rule.selector)).toContain(".visual-editor-foot");
  expect(stylesheet).not.toContain(".visual-editor-bar");
});
