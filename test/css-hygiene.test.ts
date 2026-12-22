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
  "bg", "surface", "raised", "ink", "ink-2", "ink-soft", "muted", "faint", "line", "line-strong",
  "hairline", "hover", "active", "field", "focus", "selected",
  "green", "paper", "paper-raised", "paper-deep", "accent", "accent-2", "accent-soft", "positive",
  "warning", "critical", "shadow", "ring", "ring-focus", "font-display", "radius", "ease", "t-fast",
  "t", "t-slow", "canvas", "text", "solid", "on-solid", "float-ease", "float-bg", "float-shadow",
  "reader-glass", "reader-glass-strong", "reader-blur", "glass-shadow", "spring", "sheet-shadow",
  "comment-rail-layer", "comment-panel-layer", "comment-compose-layer", "artifact-canvas",
];

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== "node_modules") return cssFiles(path);
    return entry.name.endsWith(".css") ? [path] : [];
  });
}

describe("web stylesheet hygiene", () => {
  it("keeps retired bundles and aliases out of the web UI", () => {
    expect(retiredStylesheets.filter(file => existsSync(absolute(file)))).toEqual([]);
    const alias = new RegExp(`--(?:${retiredTokens.join("|")})(?![\\w-])`);
    for (const file of roots.flatMap(root => cssFiles(absolute(root)))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(alias);
    }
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
