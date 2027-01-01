import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { matchesGlob } from "node:path";
import { ESLint } from "eslint";
import stylelint, { type Config } from "stylelint";
import { describe, expect, it } from "vitest";
import { shortcutTiles } from "../packages/contracts/src/launch";

const require = createRequire(import.meta.url);
const { ownLook, ownStyles }: Record<"ownLook" | "ownStyles", Record<string, string>> = require("../scripts/design/exceptions.mjs");
const { designStylelint, designStylelintPlugins }: { designStylelint: (files: string[]) => { rules: Config["rules"] }; designStylelintPlugins: Config["plugins"] } = require("../scripts/design/stylelint.mjs");

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 2 ** 26 }).split("\n").filter(file => file && !file.startsWith("public/vendor/") && existsSync(file));
const named = (file: string, list: object) => Object.keys(list).some(pattern => matchesGlob(file, pattern));
const eslint = new ESLint();

const shared = [
  ["no-raw-color", 'export const look = { color: "#ab12cd" };'],
  ["no-raw-size", "export const look = { fontSize: 15 };"],
  ["no-raw-class", 'export const look = "m-0 text-[15px] bg-[#fff]";'],
] as const;
const page = [
  ["no-inline-style", "export const Part = () => <div style={{ padding: 13 }} />;"],
  ["see-through", 'export const look = "sm:backdrop-blur-md";'],
  ["icon-props", 'import { Pin } from "lucide-react"; export const Part = () => <Pin size={18} />;'],
  ["use-components", "export const Part = () => <button>Go</button>;"],
  ["no-blocking-dialogs", 'window.confirm("Delete?");'],
  ["no-marketing", 'export const look = "mkt-panel";'],
] as const;
const phone = [
  ["native-steps", "export const look = { padding: 13 };"], ["native-steps", "export const look = { duration: 200 };"],
  ["native-steps", "export const look = { opacity: on ? 0.4 : 1 };"], ["native-steps", 'export const look = "m-0 active:opacity-70";'],
  ["native-steps", 'export const part = <Icon name="pin" size={22} />;'], ["native-steps", "fade.set(withTiming(1));"],
  ["no-marketing", 'export const look = "mkt-panel";'],
] as const;
const site = [
  ["no-drawn-app", 'import { Button } from "@reslope/ui/design/button"; export const Part = Button;'],
  ["icon-props", 'import { Pin } from "lucide-react"; export const Part = () => <Pin size={18} />;'],
  ["no-blocking-dialogs", 'window.confirm("Delete?");'],
] as const;

/** Each part of the product, a file of it, mostly one that it does not have yet, and what must not get into it. */
const surfaces = {
  "Web app": ["apps/web/src/probe.tsx", [...shared, ...page]],
  "Shared parts": ["packages/ui/library/probe.tsx", [...shared, ...page]],
  "Catalogue": ["packages/ui/design/probe.tsx", [...shared, ...page.filter(([rule]) => rule !== "use-components")]],
  "Desktop window": ["apps/desktop/src/app/probe.ts", [...shared, ...page.filter(([rule]) => ["see-through", "no-blocking-dialogs", "no-marketing"].includes(rule))]],
  "Desktop packaging": ["apps/desktop/package/probe.mts", shared],
  "iPhone app": ["apps/mobile/src/parts/probe.tsx", [...shared, ...phone]],
  "Android app": ["apps/mobile/src/parts/probe.android.tsx", [...shared, ...phone]],
  "Phone page for shared data": ["apps/mobile/frame/probe.ts", shared],
  "Pages of the server": ["src/lib/probe.ts", shared],
  // A rule about promises needs a file that is there.
  "API": ["apps/api/src/server.ts", shared],
  "Command line": ["cli/src/probe.ts", shared],
  "Client packages": ["packages/client/src/probe.ts", shared],
  "Website": ["website/src/probe.tsx", [...shared, ...site]],
  "App in the website": ["website/app/phone/probe.tsx", shared.filter(([rule]) => rule !== "no-raw-size")],
  "A folder that nobody has made yet": ["apps/watch/src/probe.tsx", shared],
} as const;

describe("every part of the product is under the design rules", () => {
  for (const [surface, [filePath, wrong]] of Object.entries(surfaces)) it(surface, async () => {
    for (const [rule, source] of wrong) {
      const [result] = await eslint.lintText(source, { filePath });
      expect(result.messages.filter(({ severity }) => severity === 2).map(({ ruleId }) => ruleId), `${filePath}: ${source}`).toContain(`design-system/${rule}`);
    }
  });

  it("leaves out no source file without a reason", async () => {
    const source = files.filter(file => /\.(?:[cm]?[jt]sx?)$/.test(file) && !file.endsWith(".d.ts") && !named(file, ownLook)), free: string[] = [];
    for (const file of source) {
      const config = await eslint.calculateConfigForFile(file) as { rules?: Record<string, [number]> } | undefined;
      if (["no-raw-color", "no-raw-size", "no-raw-class"].some(rule => config?.rules?.[`design-system/${rule}`]?.[0] !== 2)) free.push(file);
    }
    // The systems give their own controls their sizes, and these draw them for the demo.
    expect(free.filter(file => !file.startsWith("website/app/phone/"))).toEqual([]);
    expect(source.length).toBeGreaterThan(1000);
  }, 60_000);

  it("switches no design rule off in a comment", () => {
    const off = files.filter(file => /\.(?:[cm]?[jt]sx?|css)$/.test(file) && file !== "test/design-coverage.test.ts")
      .filter(file => /(?:eslint|stylelint)-disable[^\n]*(?:design-system|tailwind\/|scale-unlimited|color-|declaration-)|\/[/*]\s*eslint-disable\s*(?:\*\/|$)|\/\*\s*stylelint-disable\s*\*\//m.test(readFileSync(file, "utf8")));
    expect(off).toEqual([]);
  });

  it("has no exception that nothing needs", () => {
    for (const pattern of Object.keys({ ...ownLook, ...ownStyles })) expect(files.some(file => matchesGlob(file, pattern)), pattern).toBe(true);
  });
});

describe("every stylesheet is under the design rules", () => {
  const wrong = { color: ".row-a { color: #abc; }", size: ".row-a { font-size: 15px; }", space: ".row-a { gap: 11px; }", corner: ".row-a { border-radius: 7px; }", motion: ".row-a { transition: opacity 100ms ease; }", glass: ".row-a { backdrop-filter: blur(12px); }" };
  it.each(["apps/web/src", "apps/desktop/src/app", "apps/mobile/src", "apps/mobile/frame", "packages/ui/library", "src/lib", "website/src", "website/app/phone", "apps/watch/src"])("%s", async folder => {
    for (const [what, code] of Object.entries(wrong)) {
      const { results: [result] } = await stylelint.lint({ code, codeFilename: `${process.cwd()}/${folder}/probe.css` });
      expect(result.warnings.length, `${what} in ${folder}`).toBeGreaterThan(0);
    }
  });

  it("leaves out no file without a reason", async () => {
    for (const file of files.filter(file => file.endsWith(".css") && !named(file, ownStyles))) {
      const rules = (await stylelint.resolveConfig(file))?.rules ?? {};
      for (const rule of ["scale-unlimited/declaration-strict-value", "declaration-property-value-disallowed-list", "design-system/see-through"]) expect(rules[rule], `${rule} in ${file}`).toBeTruthy();
    }
  });
});

describe("what no linter reads", () => {
  it("takes the styles in HTML pages from the tokens too", async () => {
    const config = { plugins: designStylelintPlugins, rules: designStylelint([]).rules };
    for (const file of files.filter(file => file.endsWith(".html") && !named(file, ownLook) && !file.includes("/test/"))) {
      const html = readFileSync(file, "utf8");
      const code = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(([, css]) => css).join("\n") + [...html.matchAll(/\sstyle="([^"]*)"/g)].map(([, css], at) => `\n.inline-${at} { ${css} }`).join("");
      const { results: [result] } = await stylelint.lint({ code, config });
      expect(result.warnings.map(({ text }) => text), file).toEqual([]);
    }
  });

  /** A color, a text size or a corner that Swift or Kotlin sets itself. Black, white and clear in a mask or under a photo are none. */
  const typed = /\bColor\((?:red|hue|white):|\bColor\(0x|parseColor\(|\.(?:blue|green|red|orange|yellow|pink|purple|teal|indigo|mint|cyan|brown)\b(?!\()|#[\da-fA-F]{6}\b|\.system\(size:\s*\d|cornerRadius[:=(]\s*\d/;
  it("leaves no color or size to the native code", () => {
    const found = files.filter(file => /\.(?:swift|kt|java)$/.test(file) && !/\/(?:test|fixtures)\//.test(file))
      .flatMap(file => readFileSync(file, "utf8").split("\n").filter(line => typed.test(line)).map(line => `${file.split("/").at(-1)}: ${line.trim()}`));
    const swift = (hex: string) => `Color(red: ${["red", "green", "blue"].map((name, at) => `${at ? `${name}: ` : ""}0x${hex.slice(1 + 2 * at, 3 + 2 * at).toUpperCase()} / 255`).join(", ")})`;
    // The widget draws the signs of the tiles, in the same colors as the app and the web.
    expect(found).toEqual([expect.stringContaining(swift(shortcutTiles.blue)), expect.stringContaining(swift(shortcutTiles.green))]);
  });

  it("moves the drawer by the same numbers on both phones", () => {
    const read = (file: string) => readFileSync(`apps/mobile/modules/blur-drawer/${file}`, "utf8");
    const swift = read("ios/DrawerMotion.swift"), kotlin = read("android/src/main/java/com/blurdrawer/DrawerMotion.kt");
    for (const [ours, theirs] of [["response", "RESPONSE"], ["projection", "PROJECTION"], ["rubberBandStrength", "RUBBER_BAND_STRENGTH"]])
      expect(new RegExp(`let ${ours}: CGFloat = ([\\d.]+)`).exec(swift)?.[1]).toBe(new RegExp(`${theirs} = ([\\d.]+)f`).exec(kotlin)?.[1]);
    expect(/width, ([\d.]+)\) \* ([\d.]+)/.exec(swift)?.slice(1)).toEqual(/width, ([\d.]+)f\) \* ([\d.]+)f/.exec(kotlin)?.slice(1));
  });

  it("gives the phones the durations of the web", async () => {
    const css = readFileSync("packages/ui/design/tokens.css", "utf8"), theme = readFileSync("apps/mobile/src/theme.ts", "utf8");
    for (const name of ["fast", "base", "slow"]) expect(new RegExp(`\\b${name}: (\\d+)`).exec(theme)?.[1], name).toBe(new RegExp(`--duration-${name}: calc\\((\\d+)ms`).exec(css)?.[1]);
  });

  it("has a drawing for every iPhone icon in the phone on the website", () => {
    const app = readFileSync("apps/mobile/src/parts/icons.ts", "utf8"), shim = readFileSync("website/app/phone/shims/expo-ui.tsx", "utf8");
    const used = [...app.matchAll(/ios: (?:ios26 \? "([^"]+)" : )?"([^"]+)"/g)].flatMap(([, newer, name]) => newer ? [newer, name] : [name]);
    const drawn = [...shim.slice(shim.indexOf("const symbols"), shim.indexOf("\n};")).matchAll(/^ {2}"?([\w.]+)"?: \{/gm)].map(([, name]) => name);
    expect(used.length).toBe(app.match(/Icon\.select\(/g)!.length + app.match(/ios26 \?/g)!.length);
    expect(used.filter(name => !drawn.includes(name))).toEqual([]);
  });
});
