import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

it("starts with the background of the web interface", () => {
  const tokens = readFileSync(fileURLToPath(import.meta.resolve("@reslope/ui/design/tokens.css")), "utf8");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  // Both are greys, so the lightness alone gives the colour.
  const greys = (name: string) => Array.from(tokens.matchAll(new RegExp(`--${name}: oklch\\(([\\d.]+)% `, "g")), ([, lightness]) => {
    const linear = (Number(lightness) / 100) ** 3;
    return Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055));
  });
  for (const [name, token] of [["background", "background"], ["ground", "muted"]]) {
    const own = main.match(new RegExp(`const ${name} = \\(theme: Theme\\) => isDark\\(theme\\) \\? "#(\\w{6})" : "#(\\w{6})"`))!.slice(1), [light, dark] = greys(token);
    assert.deepEqual(own.map(color => parseInt(color.slice(0, 2), 16)), [dark, light], name);
  }
});

it("uses only values that the web interface or the app defines", () => {
  const own = readFileSync(new URL("../src/app/app.css", import.meta.url), "utf8");
  const tokens = readFileSync(fileURLToPath(import.meta.resolve("@reslope/ui/design/tokens.css")), "utf8");
  const defined = new Set(Array.from((own + tokens).matchAll(/(--[\w-]+)\s*:/g), match => match[1]));
  assert.deepEqual(Array.from(own.matchAll(/var\((--[\w-]+)/g), match => match[1]).filter(name => !defined.has(name)), []);
});
