import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const absolute = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const roots = ["apps/web/src", "packages/ui"];
const retiredStylesheets = [
  "apps/web/src/styles.css",
  "packages/ui/site.css",
  "packages/ui/workspace.css",
  "packages/ui/sharing.css",
  "packages/ui/collection.css",
];
const retiredTokens = [
  "bg", "surface", "raised", "ink", "ink-2", "ink-soft", "faint", "line", "line-strong",
  "hairline", "hover", "active", "field", "focus", "selected",
  "green", "paper", "paper-raised", "paper-deep", "accent-2", "accent-soft", "positive",
  "critical", "shadow", "ring-focus", "font-display", "ease", "t-fast",
  "t", "t-slow", "canvas", "text", "solid", "on-solid", "float-ease", "float-bg", "float-shadow",
  "reader-glass", "reader-glass-strong", "reader-blur", "glass-shadow", "spring", "sheet-shadow",
  "comment-rail-layer", "comment-panel-layer", "comment-compose-layer", "artifact-canvas",
];

function sources(dir: string, extension = /\.css$/): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== "node_modules") return sources(path, extension);
    return extension.test(entry.name) ? [path] : [];
  });
}

describe("web stylesheet hygiene", () => {
  it("keeps retired bundles and aliases out of the web UI", () => {
    expect(retiredStylesheets.filter(file => existsSync(absolute(file)))).toEqual([]);
    const alias = new RegExp(`--(?:${retiredTokens.join("|")})(?![\\w-])`);
    for (const file of roots.flatMap(root => sources(absolute(root)))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(alias);
    }
  });

  it("uses only color and radius names that the token generator writes", () => {
    const tokens = readFileSync(absolute("packages/ui/design/tokens.css"), "utf8");
    const files = [...roots, "src"].flatMap(root => sources(absolute(root), /\.(?:css|tsx?)$/));
    for (const file of files) {
      const used = [...readFileSync(file, "utf8").matchAll(/(?<!--theme)\((--(?:color|radius)[\w-]*)/g)].map(match => match[1]);
      expect(used.filter(name => !tokens.includes(`${name}:`)), file).toEqual([]);
    }
  });

  it("has keyframes for every animation that a class names", () => {
    const read = (extension: RegExp) => roots.flatMap(root => sources(absolute(root), extension)).map(file => readFileSync(file, "utf8")).join("\n");
    const used = [...read(/\.tsx?$/).matchAll(/animate-\[([a-z][a-z0-9-]*)/g)].map(match => match[1]);
    const defined = new Set([...read(/\.css$/).matchAll(/@keyframes ([\w-]+)/g)].map(match => match[1]));
    expect(used.length).toBeGreaterThan(5);
    expect([...new Set(used)].filter(name => !defined.has(name))).toEqual([]);
  });

  it("keeps reduced motion in the shared motion tokens and leaves progress visible", () => {
    const tokens = readFileSync(absolute("packages/ui/design/tokens.css"), "utf8");
    const reducedMotion = tokens.match(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{([^}]*)\}/)?.[1];
    expect(reducedMotion).toBeDefined();
    for (const duration of ["instant", "fast", "base", "slow", "spring"]) {
      expect(reducedMotion).toContain(`--duration-${duration}: 0ms`);
    }
    expect(reducedMotion).not.toContain("--duration-progress");
    expect(readFileSync(absolute("apps/web/src/base.css"), "utf8")).toContain("animation: spin var(--duration-progress)");
  });
});
