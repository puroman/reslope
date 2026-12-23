import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkTextContrast, generate } from "./tokens.mjs";

test("emits deterministic stylesheets for the approved palette", () => {
  const { files } = generate();
  assert.deepEqual(files, generate().files);
  for (const [name, contents] of Object.entries(files)) {
    assert.equal(contents, readFileSync(new URL(`../../packages/ui/design/${name}`, import.meta.url), "utf8"));
    assert.match(contents, /html\[data-theme="dark"\]\s*\{\s*--background:\s*oklch\(0\.0% 0\.000 0\)/);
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
  const gray = L => ({ L, C: 0, H: 0 });
  const names = generate().files["tokens.css"].match(/(?<=--)[\w-]+(?=:)/g).map(name => name.replace(/^color-/, ""));
  const colors = Object.fromEntries(names.map(name => [name, gray(/foreground|text|^on-/.test(name) ? 0 : 1)]));
  colors.success = colors.destructive = gray(0);
  colors["destructive-foreground"] = gray(1);
  assert.deepEqual(checkTextContrast({ light: colors }), []);
  assert.deepEqual(checkTextContrast({ light: { ...colors, "card-foreground": gray(.7) } }),
    ["light card-foreground on card: 2.67:1 (requires 4.5:1)"]);
});

const block = (css, selector) => css.slice(css.indexOf(selector + " {")).match(/\{([^}]*)\}/)[1];
const values = css => Object.fromEntries([...css.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));

test("writes the shadcn names in both themes and keeps the old names on them", () => {
  const css = generate().files["tokens.css"];
  for (const selector of [":root", 'html[data-theme="dark"]']) {
    const theme = values(block(css, selector));
    for (const name of ["card", "popover", "primary", "secondary", "muted", "accent", "sidebar", "sidebar-primary", "sidebar-accent"]) {
      assert.match(theme[name], /^oklch/, name);
      assert.match(theme[name + "-foreground"], /^oklch/, name);
    }
    for (const name of ["background", "foreground", "border", "input", "ring", "sidebar-border", "sidebar-ring"]) assert.match(theme[name], /^oklch/, name);
    assert.equal(theme["color-bg"], "var(--background)");
    assert.equal(theme["color-bg-hover"], "var(--accent)");
    assert.equal(theme["color-accent"], "var(--brand)");
    for (const [name, value] of Object.entries(theme)) {
      const source = value.match(/^var\(--([\w-]+)\)$/)?.[1];
      if (source) assert.ok(source in theme, `--${name} points at a missing --${source}`);
    }
  }
});

test("takes the installation's accent color for the brand and the focus ring only", () => {
  const [ours, theirs] = [undefined, { accent: "#b45309" }].map(settings => values(block(generate(settings).files["tokens.css"], ":root")));
  const changed = Object.keys(ours).filter(name => ours[name] !== theirs[name]);
  assert.deepEqual(changed, ["ring", "sidebar-ring", "brand"]);
});
