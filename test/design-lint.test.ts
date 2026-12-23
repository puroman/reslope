import { createRequire } from "node:module";
import { Linter } from "eslint";
import stylelint, { type Config } from "stylelint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
type CssOverride = NonNullable<Config["overrides"]>[number];
const { designEslint }: { designEslint: (files: string[], options: { catalogue: boolean }) => Linter.Config } =
  require("../scripts/design/eslint-plugin.mjs");
const { designStylelint }: { designStylelint: (files: string[]) => CssOverride } = require("../scripts/design/stylelint.mjs");
const { default: stylelintConfig }: { default: Config & { overrides: CssOverride[] } } = require("../stylelint.config.mjs");

const lint = new Linter();
const tsFiles = ["**/*.{ts,tsx}"];

function lintJs(source: string, catalogue: boolean) {
  return lint.verify(source, [
    { files: tsFiles, languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } } },
    designEslint(tsFiles, { catalogue }),
  ], { filename: "fixture.tsx" }).map(diagnostic => diagnostic.ruleId);
}

describe("design ESLint fixtures", () => {
  it.each([
    ["no-inline-style", 'const style = {"--offset": "1%"} as const; <div style={style} />',
      'const style = {padding: 13}; <div style={{...style, "--offset": "1%"}} />'],
    ["no-raw-color", 'const link = <a href="#abc" />; <path fill="currentColor" />',
      'const paint = `0 0 #ab123f`; <path fill="red" />'],
    ["no-raw-color", 'const paint = "var(--color-text)";', 'const paint = `oklch(${lightness} 0 0)`;'],
    ["icon-props", 'import {Pin as Icon} from "lucide-react"; <Icon size={14} />',
      'import {Pin as Icon} from "lucide-react"; <Icon size={18} strokeWidth={2} />'],
    ["icon-props", 'import * as Icons from "lucide-react"; <Icons.Pin size={20} />',
      'import * as Icons from "lucide-react"; <Icons.Pin size={size} />'],
    ["icon-props", 'import {Globe, FileText} from "lucide-react"; const Icon = flag ? Globe : FileText; <Icon size={20} />',
      'import {Globe, FileText} from "lucide-react"; const Icon = flag ? Globe : FileText; <Icon size={28} />'],
    ["use-components", '<Pressable className="row-action" />', '<button className={active ? "row" : "icon-btn"} />'],
    ["use-components", 'const classes = clsx({row: active}); <Pressable className={classes} />',
      'const classes = clsx({btn: active}); <Pressable className={classes} />'],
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
    expect(lintJs('<button className="btn" />', true)).toContain("design-system/use-components");
  });
});

const cssConfig: Config = {
  ...stylelintConfig,
  overrides: [...stylelintConfig.overrides, designStylelint(["fixture/**/*.css"])],
};
const cataloguePath = "packages/ui/design/fixture.css";

async function lintCss(code: string, codeFilename = cataloguePath) {
  const result = await stylelint.lint({ code, codeFilename, config: cssConfig });
  const [file] = result.results;
  expect(file.invalidOptionWarnings).toEqual([]);
  return file.warnings.map(warning => warning.rule);
}

describe("design Stylelint fixtures", () => {
  it.each([
    ["scale-unlimited/declaration-strict-value", ".ds-a { font: var(--type-body); gap: var(--space-2); }", ".ds-a { font-size: 15px; gap: 11px; }"],
    ["scale-unlimited/declaration-strict-value", ".ds-a { font-variant-numeric: tabular-nums; }", ".ds-a { font-weight: 600; }"],
    ["declaration-property-value-disallowed-list", ".ds-a { margin: calc(var(--space-1) * -1); }", ".ds-a { margin: calc(var(--space-1) + 3px); }"],
    ["declaration-property-value-disallowed-list", ".ds-a { transition: opacity var(--duration-fast) var(--ease-out); }", ".ds-a { transition: opacity 100ms ease; }"],
    ["color-no-hex", ".ds-a { color: var(--color-text); }", ".ds-a { color: #aabbcc; }"],
    ["color-named", ".ds-a { border: 1px solid currentColor; }", ".ds-a { border: 1px solid red; }"],
    ["function-disallowed-list", ".ds-a { background: color-mix(in oklch, var(--color-text) 12%, transparent); }",
      ".ds-a { --color: rgb(10 20 30); --other: hsl(50 40% 40%); --latest: oklch(50% .1 48); }"],
    ["media-feature-name-value-allowed-list", "@media (width <= 720px) { .ds-a { display: none; } }",
      "@media (max-width: 768px) { .ds-a { display: none; } }"],
    ["declaration-no-important", ".ds-a { color: var(--color-text); }", ".ds-a { color: var(--color-text) !important; }"],
    ["no-duplicate-selectors", ".ds-a { display: grid; } .ds-b { display: flex; }", ".ds-a { display: grid; } .ds-a { display: flex; }"],
    ["selector-max-specificity", ".ds-a.ds-b.ds-c { display: grid; }", ".ds-a.ds-b.ds-c.ds-d { display: grid; }"],
    ["selector-class-pattern", ".ds-list-item { display: flex; }", ".listItem { display: flex; }"],
  ])("%s accepts its valid fixture and rejects its invalid fixture", async (rule, valid, invalid) => {
    expect(await lintCss(valid)).toEqual([]);
    expect(await lintCss(invalid)).toContain(rule);
  });

  it("reserves the ds prefix and scopes migration errors by directory", async () => {
    expect(await lintCss(".row-item { display: flex; }", "fixture/area.css")).toEqual([]);
    expect(await lintCss(".ds-button { color: red; }", "fixture/area.css")).toContain("selector-class-pattern");
    expect(await lintCss(".btn { color: red; }", "legacy/area.css")).toEqual([]);
    expect(await lintCss(":root { --test: #fff; }", "packages/ui/design/tokens.css")).toEqual([]);
  });
});
