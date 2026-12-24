import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { it } from "node:test";

type Values = Record<string, (values: Values) => unknown>;
type Compiled = { scopedVars: Record<string, Values>; vars: Values; stylesheet: Record<string, { entries: [string, Values[string]][] }[]> };

const require = createRequire(import.meta.url);
const app = dirname(dirname(fileURLToPath(import.meta.url)));

/** Compiles the app's stylesheet through its own Metro configuration, so the real Uniwind does what it does in a bundle. */
async function compile(platform: string): Promise<Compiled> {
  // Uniwind looks for the stylesheet from the working directory.
  process.chdir(app);
  const { transformer, transformerPath } = require("../metro.config.js");
  const { output } = await require(transformerPath).transform(
    { ...transformer, uniwind: { ...transformer.uniwind, cssEntryFile: "./test/theme.css" } }, app, "test/theme.css", Buffer.from(""),
    { platform, type: "module", dev: false, minify: false, customTransformOptions: {}, unstable_transformProfile: "hermes-stable" });
  let compiled: Compiled | undefined;
  const Uniwind = { __reinit(create: (runtime: object) => Compiled, themes: string[]) {
    assert.deepEqual(themes, ["light", "dark"]);
    compiled = create({});
  } };
  const define = (module: (...args: unknown[]) => void) => module(globalThis, () => ({ Uniwind }), null, null, {}, {}, []);
  new Function("__d", output[0].data.code)(define);
  return compiled!;
}

// The colors of `native.css` as a phone gets them.
const expected = {
  light: { background: "#fcfcfc", foreground: "#18181b", primary: "#18181b", ring: "#23988f", shadow: ["#09090b1a", "#09090b0f"] },
  dark: { background: "#000000", foreground: "#f4f4f5", primary: "#fafafa", ring: "#75ded4", shadow: ["#00000080", "#0000004d"] },
};

for (const [platform, font] of [["ios", "system-ui"], ["android", "normal"]] as const) {
  it(`gives ${platform} the shared theme in light and dark`, async () => {
    const { scopedVars, vars, stylesheet } = await compile(platform);
    const themed = (mode: string) => scopedVars[`__uniwind-theme-${mode}`] ?? {};
    assert.deepEqual(Object.keys(themed("light")), Object.keys(themed("dark")));
    for (const [mode, { shadow, ...colors }] of Object.entries(expected)) {
      const values = { ...vars, ...scopedVars[`__uniwind-platform-${platform}`], ...themed(mode) };
      const read = (name: string) => values[name]?.(values);
// A class sets variables of its own, which its style then reads.
      const style = (name: string) => {
        const own = Object.fromEntries(stylesheet[name]!.flatMap(({ entries }) => entries));
        return Object.fromEntries(Object.entries(own).map(([key, value]) => [key, value({ ...values, ...own })]));
      };
      for (const [name, color] of Object.entries(colors)) assert.equal(read(`--color-${name}`), color, `${mode} ${name}`);
      assert.equal(read("--font-sans"), font);
      assert.equal(read("--spacing"), 4);
      assert.equal(style("bg-background").backgroundColor, colors.background);
      assert.deepEqual(String(style("shadow-md").boxShadow).match(/#(?!0{8})\w+/g), shadow, `${mode} shadow`);
    }
  });
}

it("starts on the theme's background", () => {
  const [, splash] = require("../app.json").expo.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen");
  assert.deepEqual(splash, { backgroundColor: expected.light.background, dark: { backgroundColor: expected.dark.background } });
});
