import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { generate } from "./tokens.mjs";

test("emits deterministic stylesheets for the approved palette", () => {
  const { files } = generate();
  assert.deepEqual(files, generate().files);
  for (const [name, contents] of Object.entries(files)) {
    assert.equal(contents, readFileSync(new URL(`../../packages/ui/design/${name}`, import.meta.url), "utf8"));
    assert.match(contents, /html\[data-theme="dark"\]\s*\{\s*--color-bg:\s*oklch\(17\.0% 0\.005 75\)/);
    assert.match(contents, /--type-body:/);
  }
  const { "tokens.css": full, "tokens.min.css": compact } = files;
  assert.match(full, /--ease-spring:/);
  const declarations = css => css.replace(/\/\*[\s\S]*?\*\//g, "").match(/--[\w-]+(?=\s*:)/g);
  assert.deepEqual(declarations(compact), declarations(full));
  assert.ok(compact.length < full.length);
});

test("checks WCAG AA text contrast against the rendered palette", () => {
  assert.deepEqual(generate().contrastFailures, []);
  const { contrastFailures } = generate({ hue: 75, chroma: 5, contrast: -100, accent: "#76ded3" });
  assert.deepEqual(contrastFailures, [
    "light --color-text-tertiary on --color-bg: 3.19:1 (requires 4.5:1)",
    "dark --color-text-tertiary on --color-bg: 3.78:1 (requires 4.5:1)",
  ]);
});
