import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tint } from "../../apps/desktop/src/app/tint.ts";
import { checkDesktop, checkPalettes, generate, instanceStyles, themes } from "./palette.mjs";
import { checkWebsite } from "./tokens.mjs";

test("emits deterministic stylesheets for the approved palette", () => {
  const { files } = generate();
  assert.deepEqual(files, generate().files);
  for (const [name, contents] of Object.entries(files)) {
    assert.equal(contents, readFileSync(new URL(`../../packages/ui/design/${name}`, import.meta.url), "utf8"));
    if (!name.startsWith("tokens")) continue;
    assert.match(contents, /html\[data-theme="dark"\]\s*\{\s*--background:\s*oklch\(0\.0% 0\.000 0\)/);
    assert.match(contents, /--type-body:/);
  }
  const { "tokens.css": full, "tokens.min.css": compact } = files;
  assert.match(full, /--ease-spring:/);
  const declarations = css => css.replace(/\/\*[\s\S]*?\*\//g, "").match(/--[\w-]+(?=\s*:)/g);
  assert.deepEqual(declarations(compact), declarations(full));
  assert.ok(compact.length < full.length);
});

test("rejects weak web text and focus rings", () => {
  const { files } = generate();
  const css = files["tokens.css"].replace(/--card-foreground: [^;]+/, "--card-foreground: oklch(70% 0 0)")
    .replace(/--ring: [^;]+/, "--ring: #ffffff");
  const failures = checkPalettes({ ...files, "tokens.css": css });
  assert.ok(failures.includes("Web light card-foreground on card: 2.67:1 (requires 4.5:1)"));
  assert.ok(failures.includes("Web light ring on card: 1.00:1 (requires 3:1)"));
});

for (const [name, system] of [["iPhone", "ios"], ["Android", "android"]]) {
  test(`rejects a weak ${name} pair without changing the other phone`, () => {
    const { files } = generate();
    const css = files["native.css"].replace(new RegExp(`(@variant ${system} [^}]*--dark-grouped: )[^;]+`), "$1#ffffff");
    const failures = checkPalettes({ ...files, "native.css": css });
    assert.ok(failures.some(line => line.startsWith(`${name} dark foreground on grouped:`)));
    assert.ok(failures.every(line => line.startsWith(name)));
  });
}

test("rejects quiet desktop text that disappears only while pressing a button", () => {
  assert.deepEqual(checkDesktop(tint), []);
  const failures = checkDesktop(back => back === "#777777" ? { ...tint(back), press: tint(back).quiet } : tint(back));
  assert.ok(failures.includes("Desktop #777777 quiet on press: 1.00:1 (requires 4.5:1)"));
});

const marketing = readFileSync(new URL("../../packages/ui/design/marketing.css", import.meta.url), "utf8");

for (const mode of ["light", "dark"]) {
  test(`rejects a weak website label in ${mode} mode`, () => {
    assert.deepEqual(checkWebsite(marketing), []);
    let index = 0;
    const weak = marketing.replace(/--mkt-label-sky-ink: [^;]+/g, original =>
      index++ === (mode === "light" ? 0 : 1) ? "--mkt-label-sky-ink: #888888" : original);
    const failures = checkWebsite(weak);
    assert.equal(failures.length, 1);
    assert.ok(failures[0].startsWith(`Website ${mode} --mkt-label-sky-ink on --mkt-label-sky:`));
  });
}

test("checks the terminal text inherited by both website palettes", () => {
  const weak = marketing.replace(/--mkt-terminal-quiet: [^;]+/, "--mkt-terminal-quiet: #000000");
  assert.deepEqual(checkWebsite(weak).map(line => line.split(":")[0]), [
    "Website light --mkt-terminal-quiet on --mkt-terminal",
    "Website dark --mkt-terminal-quiet on --mkt-terminal",
  ]);
});

const block = (css, selector) => css.slice(css.indexOf(selector + " {")).match(/\{([^}]*)\}/)[1];
const values = css => Object.fromEntries([...css.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));

test("gives every avatar tone a hue of its own, so no person looks switched off", () => {
  const css = generate().files["tokens.css"];
  const tones = [...block(css, ":root").matchAll(/--color-avatar-\d+: oklch\([\d.]+% ([\d.]+) ([\d.]+)\)/g)].map(([, chroma, hue]) => [Number(chroma), Number(hue)]);
  assert.equal(tones.length, 8);
  for (const [chroma] of tones) assert.ok(chroma > .07, `chroma ${chroma}`);
  assert.equal(new Set(tones.map(([, hue]) => hue)).size, 8);
});

test("writes the shadcn names in both themes and no second name for the same color", () => {
  const css = generate().files["tokens.css"];
  for (const selector of [":root", 'html[data-theme="dark"]']) {
    const theme = values(block(css, selector));
    for (const name of ["card", "popover", "primary", "secondary", "muted", "accent", "sidebar", "sidebar-primary", "sidebar-accent"]) {
      assert.match(theme[name], /^oklch/, name);
      assert.match(theme[name + "-foreground"], /^oklch/, name);
    }
    for (const name of ["background", "foreground", "border", "input", "ring", "sidebar-border", "sidebar-ring"]) assert.match(theme[name], /^oklch/, name);
    for (const [name, value] of Object.entries(theme)) {
      assert.doesNotMatch(value, /^var\(--[\w-]+\)$/, `--${name} is an alias`);
      for (const [, source] of value.matchAll(/var\(--([\w-]+)\)/g)) assert.ok(source in theme, `--${name} uses a missing --${source}`);
    }
  }
});

test("takes the installation's accent color for the brand and the focus ring only", () => {
  const [ours, theirs] = [undefined, { accent: "#b45309" }].map(settings => values(block(generate(settings).files["tokens.css"], ":root")));
  const changed = Object.keys(ours).filter(name => ours[name] !== theirs[name]);
  assert.deepEqual(changed, ["ring", "sidebar-ring", "brand"]);
});

test("lets every theme and any accent through the contrast check", () => {
  for (const theme of Object.keys(themes)) for (const accent of ["#76ded3", "#1e3a8a", "#facc15", "#dc2626", "#16a34a", "#7c3aed", "#000000", "#ffffff"]) {
    assert.deepEqual(generate({ accent, theme }).contrastFailures, [], `${theme} ${accent}`);
  }
});

test("gives a panel over an artifact its own quiet text, after everything that sets another", () => {
  const css = generate().files["tokens.css"];
  for (const tone of ["light", "dark"]) {
    const rule = `html[data-canvas-tone="${tone}"] [data-on-canvas] {`, quiet = values(css.slice(css.indexOf(rule)).match(/\{([^}]*)\}/)[1]);
    assert.deepEqual(Object.keys(quiet), ["muted-foreground", "color-text-secondary"]);
    assert.ok(css.indexOf(rule) > css.lastIndexOf("--color-text-disabled"), tone);
  }
});

test("a theme changes the grays only", () => {
  const [ours, theirs] = ["neutral", "warm"].map(theme => values(block(generate({ theme }).files["tokens.css"], ":root")));
  const changed = Object.keys(ours).filter(name => ours[name] !== theirs[name]);
  assert.ok(changed.includes("background") && changed.includes("foreground"));
  for (const name of ["card", "brand", "ring", "success", "destructive", "color-avatar-0"]) assert.ok(!changed.includes(name), name);
});

// `apps/mobile/test/theme.test.mts` compiles this file with Uniwind.
const native = generate().files["native.css"];

test("gives an iPhone the web's colors and shadows, and Android the same but for its surfaces", () => {
  const web = generate().files["tokens.css"];
  const systems = ["ios", "android"].map(system => values(block(native, `@variant ${system}`)));
  const [light, dark] = [["light", ":root"], ["dark", 'html[data-theme="dark"]']].map(([mode, selector]) => {
    const tokens = values(block(web, selector));
    const expected = Object.fromEntries(Object.entries(tokens)
      .filter(([name]) => !/^(chevron|glass|glass-strong|glass-panel|shadow-overlay)$/.test(name))
      .map(([name, value]) => [/^(color|shadow)-/.test(name) ? name : `color-${name}`, value.replace(/var\(--([\w-]+)\)/g, (_, source) => tokens[source])]));
    const shared = values(block(native, `@variant ${mode}`));
    const [ios, android] = systems.map(system => Object.fromEntries(Object.entries(shared)
      .map(([name, value]) => [name, value.replace(/var\(--([\w-]+)\)/, (_, source) => system[source])])));
    const phoneOnly = Object.fromEntries(["accent-text", "sheet", "grouped", "tone", "paper", "ink", "on-light", "glass", "mark", "drawer-near", "drawer-far", "drawer-solid"].map(name => [`color-${name}`, ios[`color-${name}`]]));
    assert.deepEqual(ios, { ...expected, ...phoneOnly, "shadow-float": ios["shadow-float"] });
    assert.equal(phoneOnly["color-sheet"], expected["color-card"]);
    for (const name of ["background", "muted", "bg-active", "sheet", "grouped", "tone"]) assert.notEqual(android[`color-${name}`], ios[`color-${name}`], `${mode} ${name}`);
    assert.equal(android["color-foreground"], ios["color-foreground"]);
    return ios;
  });
  assert.deepEqual(Object.keys(light), Object.keys(dark));
  assert.notEqual(light["color-background"], dark["color-background"]);
});

test("gives native screens the web's radii and phone type", () => {
  const theme = values(block(native, "@theme static"));
  const tailwind = readFileSync(new URL("../../apps/web/src/tailwind.css", import.meta.url), "utf8");
  for (const [, step, sign, offset] of tailwind.matchAll(/--radius-(\w+): (?:calc\()?var\(--radius\)(?: ([+-]) (\d+)px\))?;/g)) {
    // Only the web has the corner of its rows and fields.
    if (step === "box") continue;
    assert.equal(theme[`radius-${step}`], `${8 + Number((sign ?? "+") + (offset ?? 0))}px`, step);
  }
  assert.equal(theme.spacing, "4px");
  const sizes = ["2xs", "xs", "base", "lg", "2xl", "3xl"].map(step => `${theme[`text-${step}`]}/${theme[`text-${step}--line-height`]}`);
  assert.deepEqual(sizes, ["11px/16px", "13px/18px", "16px/24px", "17px/24px", "24px/32px", "30px/36px"]);
});

test("takes a look without a theme as neutral, and names the themes when one is unknown", () => {
  assert.deepEqual(generate({ accent: "#2563eb" }).files, generate({ accent: "#2563eb", theme: "neutral" }).files);
  assert.throws(() => generate({ accent: "#2563eb", theme: "beige" }), /There is no theme "beige"\. The themes are neutral, /);
});

test("the instance sheet adds precisely the changed colors to the bundled rules", () => {
  assert.equal(instanceStyles(), "");
  const rules = css => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) =>
    [selector.replace(/\s+/g, ""), Object.fromEntries(Object.entries(values(body)).map(([name, value]) => [name, value.replace(/\s+/g, "")]))]);
  const defaults = rules(generate().colors);
  for (const options of [{ color: "#1e3a8a" }, { theme: "cool" }, { color: "#1e3a8a", theme: "warm" }]) {
    const full = rules(generate({ accent: options.color, theme: options.theme }).colors);
    const changes = full.map(([selector, values], index) => [selector,
      Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== defaults[index][1][name]))]);
    assert.deepEqual(rules(instanceStyles(options)), changes.filter(([, values]) => Object.keys(values).length));
  }
});

test("gives the server's own pages the colors of the web and no others", () => {
  const { files, server } = generate(), web = files["tokens.css"], tokens = JSON.parse(server);
  const [light, dark] = [":root", 'html[data-theme="dark"]'].map(selector => values(block(web, selector)));
  const named = [...tokens.page.style.matchAll(/--([\w-]+):([^;}]+)/g)].map(([, name, value]) => [name, value]), once = named.length / 3;
  named.forEach(([name, value], at) => assert.equal(value, (at < once ? light : dark)[name], name));
  // White paper, no color at all, the pixels that scripts compare, and the mark of a comment with its shadow.
  const known = new Set(["#ffffff", "#0000", "rgba(0, 0, 0, 0)", "rgb(255, 255, 255)", "#0003", tokens.comment.tint, light.ring, light.foreground]);
  const colors = JSON.stringify({ ...tokens, page: { ...tokens.page, style: "" } }).match(/#[\da-f]{3,8}\b|(?:rgba?|oklch)\([^)]*\)/gi);
  assert.deepEqual(colors.filter(color => !known.has(color)), []);
});
