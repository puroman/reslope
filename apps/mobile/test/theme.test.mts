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
const fixed = { paper: "#ffffff", ink: "#000000", "on-light": "#18181b", glass: "#1c1c1eb3", mark: "#23988f" };
const shared = { light: { ...fixed, logo: "#18181b", "drawer-near": "#dcdedec9", "drawer-far": "#f9fbfb70", "drawer-solid": "#f5f6f6ef", foreground: "#18181b", primary: "#18181b", ring: "#23988f", "accent-text": "#006d66" }, dark: { ...fixed, logo: "#27272a", "drawer-near": "#101112d9", "drawer-far": "#090a0b87", "drawer-solid": "#131415ef", foreground: "#f4f4f5", primary: "#fafafa", ring: "#75ded4", "accent-text": "#75ded4" } };
const shadows = { light: ["#09090b1a", "#09090b0f"], dark: ["#00000080", "#0000004d"] };
// Each system's own colors.
const own = {
  ios: {
    light: { background: "#fcfcfc", card: "#ffffff", popover: "#ffffff", muted: "#f7f7f7", "bg-active": "#e4e4e7", sheet: "#ffffff", grouped: "#f2f2f6", tone: "#ffffff", "text-disabled": "#70707a" },
    dark: { background: "#000000", card: "#111112", popover: "#111112", muted: "#0a0a0b", "bg-active": "#27272a", sheet: "#111112", grouped: "#0a0a0b", tone: "#111112", "text-disabled": "#83838f" },
  },
  android: {
    light: { background: "#f7f9fa", card: "#ffffff", popover: "#ffffff", muted: "#ebeff1", "bg-active": "#e1e6e8", sheet: "#f1f4f5", grouped: "#f7f9fa", tone: "#e8ebec", "text-disabled": "#6b6b74" },
    dark: { background: "#121316", card: "#1e1f23", popover: "#1e1f23", muted: "#121316", "bg-active": "#33353a", sheet: "#1e1f23", grouped: "#121316", tone: "#2b2d31", "text-disabled": "#858590" },
  },
};

for (const platform of ["ios", "android"] as const) {
  it(`gives ${platform} the theme in light and dark`, async () => {
    const { scopedVars, vars, stylesheet } = await compile(platform);
    const themed = (mode: string) => scopedVars[`__uniwind-theme-${mode}`] ?? {};
    assert.deepEqual(Object.keys(themed("light")), Object.keys(themed("dark")));
    for (const mode of ["light", "dark"] as const) {
      const colors = { ...shared[mode], ...own[platform][mode] };
      const values = { ...vars, ...scopedVars[`__uniwind-platform-${platform}`], ...themed(mode) };
      const read = (name: string) => values[name]?.(values);
      // A class sets variables of its own, which its style then reads. A class without a style is left out.
      const style = (name: string) => {
        const set = Object.fromEntries((stylesheet[name] ?? []).flatMap(({ entries }) => entries));
        return Object.fromEntries(Object.entries(set).map(([key, value]) => [key, value({ ...values, ...set })]));
      };
      for (const [name, color] of Object.entries(colors)) assert.equal(read(`--color-${name}`), color, `${mode} ${name}`);
      // On Android a family's name costs medium and semibold text its weight.
      assert.equal(style("font-sans").fontFamily, platform === "ios" ? "system-ui" : undefined);
      assert.equal(style("font-mono").fontFamily, platform === "ios" ? "ui-monospace" : "monospace");
      assert.equal(read("--spacing"), 4);
      // The systems' own parts ask for these by name.
      assert.deepEqual(["2xs", "sm", "md", "base", "lg", "xl", "sheet-title"].map(step => [read(`--text-${step}`), read(`--text-${step}--line-height`)]), [[11, 16], [14, 20], [15, 20], [16, 24], [17, 24], [20, 28], [22, 28]]);
      assert.deepEqual(["sm", "lg", "panel"].map(name => read(`--radius-${name}`)), [4, 8, 26]);
      assert.deepEqual([style("text-md"), style("text-md/5.25")].map(({ fontSize, lineHeight }) => [fontSize, lineHeight]), [[15, 20], [15, 21]]);
      assert.deepEqual([style("text-plain-base").fontSize, style("text-plain-base").lineHeight], [16, undefined]);
      assert.equal(style("rounded-panel").borderTopLeftRadius ?? style("rounded-panel").borderRadius, 26);
      assert.match(String(style("shadow-float").boxShadow), /0(?:px)? 1(?:px)? 4(?:px)? (?:0(?:px)? )?#0000004d/);
      assert.equal(style("bg-background").backgroundColor, colors.background);
      assert.deepEqual(String(style("shadow-md").boxShadow).match(/#(?!0{8})\w+/g), shadows[mode], `${mode} shadow`);
    }
  });
}

it("starts on the background of each system", () => {
  const [, splash] = require("../app.json").expo.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen");
  const start = ({ light, dark }: typeof own.ios) => ({ backgroundColor: light.background, dark: { backgroundColor: dark.background } });
  assert.deepEqual(splash, { ...start(own.ios), android: start(own.android) });
});
