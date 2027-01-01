import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import colors from "@reslope/ui/design/window-colors.json" with { type: "json" };

it("shows the colors of the web interface before a page has drawn", () => {
  const tokens = readFileSync(fileURLToPath(import.meta.resolve("@reslope/ui/design/tokens.css")), "utf8");
  // Both are greys, so the lightness alone gives the colour.
  const greys = (name: string) => Array.from(tokens.matchAll(new RegExp(`--${name}: oklch\\(([\\d.]+)% `, "g")), ([, lightness]) => {
    const linear = (Number(lightness) / 100) ** 3;
    return Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055));
  });
  for (const [name, token] of [["page", "background"], ["ground", "muted"]] as const)
    assert.deepEqual([colors.light, colors.dark].map(theme => parseInt(theme[name].slice(1, 3), 16)), greys(token).slice(0, 2), name);
});

it("uses only values that the web interface or the app defines", () => {
  const own = ["app.css", "returned.css"].map(name => readFileSync(new URL("../src/app/" + name, import.meta.url), "utf8")).join("");
  const tokens = ["tokens.css", "window.css"].map(name => readFileSync(fileURLToPath(import.meta.resolve("@reslope/ui/design/" + name)), "utf8")).join("");
  const defined = new Set(Array.from((own + tokens).matchAll(/(--[\w-]+)\s*:/g), match => match[1]));
  assert.deepEqual(Array.from(own.matchAll(/var\((--[\w-]+)/g), match => match[1]).filter(name => !defined.has(name)), []);
});

// Else the material behind the sidebar has the light or dark of the system, and the sidebar's text that of the app. Only a Mac has the material.
it("gives the material of a Mac window the theme of the app", () => {
  assert.match(readFileSync(new URL("../src/main.ts", import.meta.url), "utf8"), /if \(mac\) nativeTheme\.themeSource = theme;/);
});
