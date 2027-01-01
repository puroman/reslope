import { createRequire } from "node:module";
import { ESLint, Linter } from "eslint";
import stylelint, { type Config } from "stylelint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
type CssOverride = NonNullable<Config["overrides"]>[number];
const { appEslint, designEslint, websiteEslint }: {
  appEslint: (files: string[]) => Linter.Config;
  designEslint: (files: string[], options: { catalogue: boolean }) => Linter.Config;
  websiteEslint: (files: string[], options?: { kit: boolean }) => Linter.Config;
} = require("../scripts/design/eslint-plugin.mjs");
const { tailwindEslint }: { tailwindEslint: (files: string[]) => Linter.Config } = require("../scripts/design/tailwind-lint.mjs");
const { designStylelint }: { designStylelint: (files: string[]) => CssOverride } = require("../scripts/design/stylelint.mjs");
const { default: stylelintConfig }: { default: Config & { overrides: CssOverride[] } } = require("../stylelint.config.mjs");

const lint = new Linter();
const tsFiles = ["**/*.{ts,tsx}"];

function verify(source: string, config: Linter.Config) {
  return lint.verify(source, [
    { files: tsFiles, languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } } },
    config,
  ], { filename: "fixture.tsx" });
}

const lintJs = (source: string, catalogue: boolean) =>
  verify(source, designEslint(tsFiles, { catalogue })).map(diagnostic => diagnostic.ruleId);

describe("design ESLint fixtures", () => {
  it.each([
    ["no-inline-style", 'const style = {"--offset": "1%"} as const; <div style={style} />',
      'const style = {padding: 13}; <div style={{...style, "--offset": "1%"}} />'],
    ["no-raw-color", 'const link = <a href="#abc" />; <path fill="currentColor" />',
      'const paint = `0 0 #ab123f`; <path fill="red" />'],
    ["no-raw-color", 'const paint = "var(--foreground)";', 'const paint = `oklch(${lightness} 0 0)`;'],
    ["see-through", '<aside className={cn("fixed inset-y-0 w-66", panelSurface)} />', '<aside className={cn("max-lg:fixed max-lg:w-66", "max-lg:bg-muted")} />'],
    ["see-through", '<div className="fixed inset-0 bg-background" />', '<div className="fixed inset-x-0 top-0 bg-(--card)" />'],
    ["see-through", '<div className="bg-(--glass) [backdrop-filter:var(--blur)] hover:bg-background/16" />', '<div className="bg-card/80" />'],
    ["see-through", 'const a = "relative bg-card";', 'const a = "sm:backdrop-blur-md";'],
    ["icon-props", 'import {Pin as Icon} from "lucide-react"; <Icon size={14} />',
      'import {Pin as Icon} from "lucide-react"; <Icon size={18} strokeWidth={2} />'],
    ["icon-props", 'import * as Icons from "lucide-react"; <Icons.Pin size={20} />',
      'import * as Icons from "lucide-react"; <Icons.Pin size={size} />'],
    ["icon-props", 'import {Globe, FileText} from "lucide-react"; const Icon = flag ? Globe : FileText; <Icon size={20} />',
      'import {Globe, FileText} from "lucide-react"; const Icon = flag ? Globe : FileText; <Icon size={28} />'],
    ["use-components", '<Pressable className="row-action" />', '<button className={active ? "row" : "wide"} />'],
    ["use-components", 'const classes = clsx({row: active}); <Pressable className={classes} />',
      'const classes = clsx({"ds-button": active}); <Pressable className={classes} />'],
    ["use-components", '<Popover trigger={<Button />} />', '<section popover="auto" className="ds-menu-item" />'],
    ["no-blocking-dialogs", 'const {confirm} = useConfirm(); confirm({title: "Delete?"});',
      'window.confirm("Delete?"); globalThis["prompt"]("Title"); alert("Done");'],
    ["no-blocking-dialogs", 'const {prompt} = useConfirm(); prompt({title: "Title"});',
      'const {prompt: ask} = window; ask("Title");'],
  ])("%s accepts its valid fixture and rejects its invalid fixture", (rule, valid, invalid) => {
    expect(lintJs(valid, false)).toEqual([]);
    expect(lintJs(invalid, false)).toContain(`design-system/${rule}`);
  });

  it("allows catalogue-only controls and the Lucide provider defaults", () => {
    expect(lintJs(`import {LucideProvider as Provider} from "lucide-react";
      <Provider size={16} strokeWidth={1.75}><button className="ds-button" /></Provider>;`, true)).toEqual([]);
  });
});

describe("the marketing kit and the apps stay apart", () => {
  const app = (source: string) => verify(source, appEslint(tsFiles)).map(diagnostic => diagnostic.ruleId);
  const site = (source: string, kit = false) => verify(source, websiteEslint(tsFiles, { kit })).map(diagnostic => diagnostic.ruleId);

  it.each([
    'import "@reslope/ui/design/marketing.css";',
    'import {Panel} from "../../../website/src/kit";',
    'const later = import("../../website/src/page");',
    '<div className="card mkt-panel" />',
    'const look = active ? "mkt-pill" : "";',
    '<div style={{"--mkt-paper": "none"}} />',
    'const paint = `var(--mkt-sky) ${size}`;',
  ])("no app takes it: %s", source => expect(app(source)).toContain("design-system/no-marketing"));

  it("leaves the parts of the apps alone", () =>
    expect(app('import "@reslope/ui/design/tokens.css"; <div className="unmkt-row" data-kind="marketing">Marketing website</div>')).toEqual([]));

  it.each([
    'import {Button} from "@reslope/ui/design/button";',
    'import {Library} from "../../apps/web/src/library";',
    'export {tokens} from "../../packages/ui/theme";',
    '<svg viewBox="0 0 1 1" />',
    '<canvas />',
    '<iframe src="app/web.html" />',
    '<img src="img/app-by-hand.webp" alt="" />',
    '<button className="ds-button" />',
  ])("the website does not draw the app: %s", source => expect(site(source)).toContain("design-system/no-drawn-app"));

  it("shows the app in the kit alone, and draws it nowhere", () => {
    expect(site('import {Shot} from "./kit"; <><img src="icon.svg" alt="" /><Shot name="reader" /></>')).toEqual([]);
    expect(site("<><iframe src={src} /><img src={file} /></>", true)).toEqual([]);
    expect(site("<svg />", true)).toContain("design-system/no-drawn-app");
  });
});

describe("server-rendered pages", () => {
  const eslint = new ESLint();
  it.each(["src/lib/probe.ts", "apps/api/src/server.ts", "src/lib/template-library/probe.ts"])("checks product styles only in %s", async filePath => {
    const [result] = await eslint.lintText('const page = `color:#abc;border-radius:7px;`;', { filePath });
    expect(result.messages.map(message => message.ruleId).sort()).toEqual(filePath.includes("template-library")
      ? [] : ["design-system/no-raw-color", "design-system/no-raw-size"]);
  });
});

describe("the phone apps under the design rules", () => {
  const eslint = new ESLint();
  /** With the repository's own configuration, as a file of the app would be. */
  const lintApp = async (source: string, file: string) => (await eslint.lintText(source, { filePath: `apps/mobile/src/${file}` }))
    .flatMap(({ messages }) => messages.map(({ ruleId }) => ruleId?.replace("design-system/", "")));

  it("checks classes in phone .ts helpers without treating sibling props or prose as classes", async () => {
    expect(await lintApp('const props = { className: "flex-1", title: "Wait here" }; const text = "Step 1 of 2";', "probe.ts")).toEqual([]);
    expect(await lintApp('export default "<html>Some text</html>"; const keys = ["primary", "bg-active", "avatar-0"] as const;', "probe.ts")).toEqual([]);
    expect(await lintApp('const status = () => ["Taken down", "text-destructive"];', "probe.ts")).toEqual([]);
    expect(await lintApp('export default "gap-2 gap-2";', "probe.ts")).toContain("tailwind/no-duplicate-classes");
    expect(await lintApp('const row = () => "p-1 p-2";', "probe.ts")).toContain("tailwind/no-conflicting-classes");
    expect(await lintApp('const row = "gap-[3px]";', "probe.ts")).toContain("tailwind/no-restricted-classes");
    expect(await lintApp('const props = { className: "flx" };', "probe.ts")).toContain("tailwind/no-unknown-classes");
  });

  it.each([
    ["no-raw-color", "const look = { backgroundColor: colors.card };", 'const look = { backgroundColor: "#ffffff" };'],
    ["no-raw-color", 'const look = { color: fixedColor("paper") };', 'const look = { color: dark ? "white" : colors.foreground };'],
    ["no-raw-size", 'const look = { ...typeStep("base"), width: 16 };', "const look = { fontSize: 16 };"],
    ["no-raw-size", "const look = { borderRadius: size / 2 };", "const round = 26; const look = { borderRadius: wide ? round : 0 };"],
    ["no-raw-size", 'font({ size: typeStep("lg").fontSize });', "font({ size: 17 });"],
    ["no-raw-size", 'const css = `border-radius:${corner("sm")}px`;', 'const css = `left:${x}px;border-radius:4px 4px 0 0`;'],
    ["no-raw-class", 'const row = "text-md/5.25 rounded-group bg-ink/62 android:mx-4";', 'const row = "m-0 text-[15px]/[21px]";'],
    ["no-raw-class", 'const row = "border-2 border-avatar-2 size-5.5";', 'const row = "m-0 android:rounded-t-[20px]";'],
    ["no-raw-class", 'const row = "text-text-secondary";', 'const row = "m-0 text-base/[21px]";'],
    ["no-raw-class", 'const row = "bg-tone";', 'const row = `m-0 ${open ? "dark:bg-[#27272a]" : ""}`;'],
    ["no-raw-class", 'const row = "bg-paper/50";', 'const row = "m-0 bg-white/50";'],
    ["no-raw-class", 'const row = "border-border";', 'const row = "m-0 border-red-500";'],
  ])("%s lets a design token through and stops a typed-in value, in .ts and .tsx", async (rule, valid, invalid) => {
    for (const file of ["probe.ts", "parts/probe.tsx", "parts/probe.android.tsx"]) {
      expect(await lintApp(valid, file), file).toEqual([]);
      expect(await lintApp(invalid, file), file).toContain(rule);
    }
  });
});

describe("Tailwind class fixtures", () => {
  const lintClasses = (source: string) => verify(source, tailwindEslint(tsFiles))
    .map(({ ruleId, message }) => `${ruleId?.replace("tailwind/", "")}: ${message.match(/(?:detected|classname): "?([^\s"]+)/)?.[1]}`);

  it.each([
    ["no-unknown-classes", "text-foreground sm:flex", "text-foregruond sm:flx", ["text-foregruond", "sm:flx"]],
    ["no-conflicting-classes", "p-2 px-4 sm:p-4", "p-2 p-4", ["p-2", "p-4"]],
    ["no-duplicate-classes", "flex sm:flex", "flex gap-2 flex", ["flex"]],
  ])("%s reads attributes, constants, cn() and cva()", (rule, valid, invalid, names) => {
    for (const place of [
      (classes: string) => `<div {...{ className: "${classes}", title: "Wait here" }} />`,
      (classes: string) => `const props = { className: "${classes}", title: "Wait here" }; <div {...props} />`,
      (classes: string) => `<div className={"${classes}" ?? fallback} />`,
      (classes: string) => `cn("${classes}" || fallback)`,
      (classes: string) => `const row = "m-0 ${classes}" && other;`,
      (classes: string) => `<div className="${classes}" />`,
      (classes: string) => `<div className={\`${classes} \${size}\`} />`,
      (classes: string) => `<Field buttonClassName="${classes}" field={{ className: "m-0" }} />`,
      (classes: string) => `<Field field={{ className: "${classes}" }} />`,
      (classes: string) => `const row = "m-0 ${classes}";`,
      (classes: string) => `const tones = { quiet: "m-0 ${classes}" };`,
      (classes: string) => `cn("m-0", active && "${classes}", { "${classes}": open });`,
      (classes: string) => `cva(["${classes}"]);`,
      (classes: string) => `cva("m-0", { variants: { size: { sm: "${classes}" } } });`,
      (classes: string) => `cva("m-0", { compoundVariants: [{ size: "sm", class: "${classes}" }] });`,
    ]) {
      expect(lintClasses(place(valid)), place(valid)).toEqual([]);
      const found = lintClasses(place(invalid));
      expect([...new Set(found)], place(invalid)).toEqual(names.map(name => `${rule}: ${name}`));
    }
  });

  it("checks restricted classes in spread props and nested logical expressions", () => {
    for (const name of ["p-1.25", "p-[5px]"]) {
      const source = `const props = { className: (active && "${name}") || fallback, title: "Some text" }; <div {...props} />`;
      expect(verify(source, tailwindEslint(tsFiles)).map(d => d.ruleId)).toEqual(name === "p-1.25" ? [] : ["tailwind/no-restricted-classes"]);
    }
  });

  it("allows hook classes but not a typo that looks like one", () => {
    expect(lintClasses('<div className="ds-row lib-grid ver-num reader-button home-upload-trigger spin" />')).toEqual([]);
    expect(lintClasses('<div className="place-itms-center overflow-hiden btn" />')).toEqual(
      ["place-itms-center", "overflow-hiden", "btn"].map(name => `no-unknown-classes: ${name}`));
  });

  it.each([
    ["a color of Tailwind's own", "Use a color", "bg-foreground text-(--color-text-secondary) hover:bg-ring/50 border-transparent fill-current",
      ["bg-zinc-900", "sm:hover:text-white", "[&_a]:border-t-red-500", "after:bg-black/40", "from-sky-50", "!text-teal-700", "shadow-[0_0_2px_--theme(--color-zinc-500)]"]],
    ["typed-in spacing or dimensions", "Use the spacing scale", "p-1.25 w-[75%] h-[100dvh] gap-[2cqw] top-[calc(var(--head)+--spacing(2))]",
      ["p-[5px]", "sm:-mx-[.5rem]", "gap-y-[3px]", "space-x-[1rem]", "w-[min(10px,100%)]", "h-[1px]", "size-[22px]",
        "min-w-[44px]", "max-h-[2rem]", "top-[0px]", "left-[1px]", "right-[-14px]", "bottom-[2px]", "inset-x-[3px]",
        "start-[1px]", "end-[.5rem]", "basis-[4rem]", "-translate-y-[2px]!", "[padding-inline:3px]", "[width:10rem]"]],
    ["a typed-in size", "Use a text step", "text-note/5 sm:text-xs/4 [&_h3]:text-md [&_b]:text-(length:--size) rounded-box",
      ["text-[13px]", "sm:text-[15px]/[22px]", "text-xs/[18px]", "[&_h3]:text-[1.1rem]", "rounded-[10px]", "rounded-t-[calc(var(--radius)+2px)]", "leading-[18px]", "tracking-[.5px]", "[font-size:13px]"]],
  ])("stops %s in a class", (_, message, valid, invalid) => {
    expect(lintClasses(`<div className="${valid}" />`)).toEqual([]);
    for (const name of invalid) {
      const source = `<div className="${name}" />`, found = verify(source, tailwindEslint(tsFiles)).filter(({ ruleId }) => ruleId === "tailwind/no-restricted-classes");
      expect(found.map(({ message: said }) => said.startsWith(message)), name).toEqual([true]);
    }
  });

  it("leaves a size that follows its text, and the shade of a shadow, alone", () => {
    expect(lintClasses('<div className="text-[length:inherit] rounded-[inherit]" />')).toEqual([]);
    expect(lintClasses('<code className="text-[0.875em]" />')).toEqual([]);
    expect(lintClasses('<div className="inset-shadow-[0_1px_--theme(--color-black/4%)]" />')).toEqual([]);
  });

  it("allows no hook that nothing uses", async () => {
    const { tailwindEslint: rulesOf, hookAreas, hookNames }: { tailwindEslint: (files: string[], entryPoint: string) => Linter.Config; hookAreas: string[]; hookNames: string[] } =
      require("../scripts/design/tailwind-lint.mjs");
    const unknown = new Set<string>();
    for (const [entryPoint, ...files] of [["apps/web/src/tailwind.css", "apps/web/src/**/*.{ts,tsx}", "packages/artifact-host/src/**/*.ts", "packages/ui/**/*.{ts,tsx}"], ["apps/mobile/src/global.css", "apps/mobile/src/**/*.{ts,tsx}"]] as [string, ...string[]][]) {
      const eslint = new ESLint({ overrideConfigFile: true, allowInlineConfig: false, overrideConfig: [
        { files, languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } } },
        { ...rulesOf(files, entryPoint), rules: { "tailwind/no-unknown-classes": "error" } },
      ] });
      for (const { messages } of await eslint.lintFiles(files)) for (const { message } of messages) unknown.add(/(?:detected|classname): "?([^\s"]+)/.exec(message)?.[1] ?? message);
    }
    const unused = (entries: string[], rest = "") => entries.filter(entry => ![...unknown].some(name => new RegExp(`^(?:${entry})${rest}$`).test(name)));
    expect([...unused(hookAreas, "(?:-[a-z]+)*"), ...unused(hookNames)]).toEqual([]);
  }, 30_000);

  it("leaves class order, line breaks and text that is not a class alone", () => {
    expect(lintClasses('<div className="sm:p-2   flex\n  p-1 absolute" />')).toEqual([]);
    expect(lintClasses('<div className={kind === "primary" && "flex"} />')).toEqual([]);
    expect(lintClasses('const text = "Ask the owner of the page"; const type = "text/html; charset=utf-8";')).toEqual([]);
  });
});

const cssConfig: Config = {
  ...stylelintConfig,
  overrides: [...stylelintConfig.overrides, designStylelint(["fixture/**/*.css"])],
};

async function lintCss(code: string, codeFilename = "packages/ui/design/fixture.css") {
  const result = await stylelint.lint({ code, codeFilename, config: cssConfig });
  const [file] = result.results;
  expect(file.invalidOptionWarnings).toEqual([]);
  return file.warnings.map(warning => warning.rule);
}

describe("design Stylelint fixtures", () => {
  it.each([
    ["scale-unlimited/declaration-strict-value", ".row-a { font: var(--type-body); gap: var(--space-2); }", ".row-a { font-size: 15px; gap: 11px; }"],
    ["scale-unlimited/declaration-strict-value", ".row-a { font-variant-numeric: tabular-nums; }", ".row-a { font-weight: 600; }"],
    ["declaration-property-value-disallowed-list", ".row-a { margin: calc(var(--space-1) * -1); }", ".row-a { margin: calc(var(--space-1) + 3px); }"],
    ["declaration-property-value-disallowed-list", ".row-a { transition: opacity var(--duration-fast) var(--ease-out); }", ".row-a { transition: opacity 100ms ease; }"],
    ["design-system/see-through", ".row-a { background: var(--glass); backdrop-filter: var(--blur); }", "html[data-window] { background: color-mix(in oklch, var(--muted) 86%, transparent); }"],
    ["design-system/see-through", ".row-a { backdrop-filter: none; }", ".row-a { backdrop-filter: blur(12px); }"],
    ["color-no-hex", ".row-a { color: var(--foreground); }", ".row-a { color: #aabbcc; }"],
    ["color-named", ".row-a { border: 1px solid currentColor; }", ".row-a { border: 1px solid red; }"],
    ["function-disallowed-list", ".row-a { background: color-mix(in oklch, var(--foreground) 12%, transparent); }",
      ".row-a { --color: rgb(10 20 30); --other: hsl(50 40% 40%); --latest: oklch(50% .1 48); }"],
    ["media-feature-name-value-allowed-list", "@media (width <= 720px) { .row-a { display: none; } }",
      "@media (max-width: 768px) { .row-a { display: none; } }"],
    ["declaration-no-important", ".row-a { color: var(--foreground); }", ".row-a { color: var(--foreground) !important; }"],
    ["no-duplicate-selectors", ".row-a { display: grid; } .row-b { display: flex; }", ".row-a { display: grid; } .row-a { display: flex; }"],
    ["selector-max-specificity", ".row-a.row-b.row-c { display: grid; }", ".row-a.row-b.row-c.row-d { display: grid; }"],
    ["selector-class-pattern", ".list-item { display: flex; }", ".listItem { display: flex; }"],
  ])("%s accepts its valid fixture and rejects its invalid fixture", async (rule, valid, invalid) => {
    expect(await lintCss(valid)).toEqual([]);
    expect(await lintCss(invalid)).toContain(rule);
  });

  it("keeps the ds prefix out of stylesheets in every directory", async () => {
    expect(await lintCss(".row-item { display: flex; }", "fixture/area.css")).toEqual([]);
    expect(await lintCss(".ds-button { color: red; }", "fixture/area.css")).toContain("selector-class-pattern");
    expect(await lintCss(".btn { color: red; }", "legacy/area.css")).toContain("color-named");
    expect(await lintCss(":root { --test: #fff; }", "packages/ui/design/tokens.css")).toEqual([]);
  });

  it.each(["website/src/fixture.css", "packages/ui/design/marketing.css"])("checks website measurements and motion in %s", async file => {
    expect(await lintCss(".row { gap: var(--space-2); padding: var(--mkt-gutter); transition: scale var(--mkt-time-press) var(--mkt-spring); }", file)).toEqual([]);
    for (const value of ["font-size: 15px", "gap: 11px", "margin: calc(var(--space-1) + 2px)", "border-radius: 7px", "transition: opacity 120ms ease", "animation-duration: 1s"]) {
      expect(await lintCss(`.row { ${value}; }`, file), value).toContain("declaration-property-value-disallowed-list");
    }
    expect(await lintCss(".row { font-weight: 550; }", file)).toContain("scale-unlimited/declaration-strict-value");
    expect(await lintCss(".row { z-index: 20; }", file)).toContain("scale-unlimited/declaration-strict-value");
  });

  it.each(["website/src/fixture.css", "packages/ui/design/marketing.css"])("takes the see-through surfaces of the website from tokens in %s", async file => {
    expect(await lintCss(":root { --mkt-glass-paper: color-mix(in oklab, var(--mkt-paper) 84%, transparent); } .bar { background: var(--mkt-glass-paper); backdrop-filter: var(--blur); } .window { backdrop-filter: var(--mkt-blur-window); }", file)).toEqual([]);
    for (const value of ["backdrop-filter: blur(18px)", "background: color-mix(in oklab, var(--mkt-paper) 84%, transparent)"]) expect(await lintCss(`.bar { ${value}; }`, file), value).toContain("design-system/see-through");
  });

  it("keeps the marketing kit out of the apps and its colors in tokens", async () => {
    const app = "apps/web/src/fixture.css", kit = "packages/ui/design/marketing.css", site = "website/src/fixture.css";
    for (const wrong of ['@import "@reslope/ui/design/marketing.css";', ".mkt-pill { display: flex; }", ".row-a { color: var(--mkt-paper); }", ":root { --mkt-paper: none; }"]) {
      expect(await lintCss(wrong, app), wrong).toContain("design-system/no-marketing");
      expect(await lintCss(wrong, kit), wrong).not.toContain("design-system/no-marketing");
    }
    for (const file of [kit, site]) {
      expect(await lintCss(":root { --mkt-sky: oklch(95% .03 240); } .mkt-row { padding: var(--space-3); color: var(--mkt-sky); }", file)).toEqual([]);
      expect(await lintCss(".mkt-row { background: #fff; }", file)).toContain("design-system/marketing-colors");
      expect(await lintCss(".ds-button { display: flex; }", file)).toContain("selector-class-pattern");
    }
  });
});
