import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

test("only all-Dependabot PRs can check new versions against installed or registry licenses", () => {
  const cwd = mkdtempSync(join(tmpdir(), "inventory-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Pat", "-c", "user.email=pat@example.org", "-c", "commit.gpgSign=false", ...args], { cwd }).toString().trim();
  const bot = "--author=dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>";
  const inventory = "Package\tVersion\tDeclared license\tLockfile\nexample\t1.0.0\tMIT\tcli\n";
  try {
    for (const dir of ["scripts", "cli", "docs", "config"]) mkdirSync(join(cwd, dir));
    for (const file of ["scripts/package-inventory.mjs", "scripts/license-policy.mts"]) copyFileSync(file, join(cwd, file));
    writeFileSync(join(cwd, "config/license-policy.json"), '{"allowed":["MIT","ISC"],"declared":[],"exceptionLimit":0}');
    writeFileSync(join(cwd, "config/license-exceptions.json"), "[]");
    writeFileSync(join(cwd, "docs/npm-packages.tsv"), inventory);
    writeFileSync(join(cwd, "bun.lock"), '{"lockfileVersion":1,"workspaces":{},"packages":{}}');
    const lock = (name: string, version: string) => writeFileSync(join(cwd, "cli/bun.lock"), JSON.stringify({
      lockfileVersion: 1, workspaces: {}, packages: { [name]: [name + "@" + version, "", {}] },
    }));
    lock("example", "1.0.1");
    writeFileSync(join(cwd, "registry.js"), `
      globalThis.fetch = async url => {
        if (url !== "https://registry.npmjs.org/example/1.0.1") throw new Error(url);
        return Response.json({ license: process.env.LICENSE || undefined }, { status: process.env.LICENSE === "offline" ? 503 : 200 });
      };
    `);
    git("init", "-q");
    git("commit", "--allow-empty", "-sm", "Base");
    const base = git("rev-parse", "HEAD");
    const check = (license = "MIT") => execFileSync(process.execPath, ["--preload", "./registry.js", "scripts/package-inventory.mjs", "--check"], {
      cwd, stdio: "pipe", env: { ...process.env, LICENSE: license, PR_BASE_SHA: base, PR_HEAD_SHA: git("rev-parse", "HEAD") },
    });
    expect(() => check()).toThrow(/refresh the credits/);
    git("commit", "--allow-empty", "-sm", "Human update");
    expect(() => check()).toThrow(/refresh the credits/);
    git("commit", "--allow-empty", "-sm", "Mixed update", bot);
    expect(() => check()).toThrow(/refresh the credits/);
    git("switch", "-q", "--detach", base);
    git("commit", "--allow-empty", "-sm", "Lookalike", "--author=dependabot[bot] <pat@example.org>");
    expect(() => check()).toThrow(/refresh the credits/);
    git("switch", "-q", "--detach", base);
    git("commit", "--allow-empty", "-sm", "Bot update", bot);
    git("commit", "--allow-empty", "-sm", "Second bot update", bot);
    expect(() => check()).not.toThrow();
    expect(() => check("ISC")).toThrow(/license changed/i);
    for (const license of ["", "UNKNOWN", "offline"]) expect(() => check(license)).toThrow(/license of example@1.0.1/i);
    const install = (name: string, version: string, license?: string) => {
      const folder = join(cwd, "cli/node_modules", name);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "package.json"), JSON.stringify({ name, version, license }));
    };
    install("example", "1.0.1", "ISC");
    expect(() => check("MIT")).toThrow(/license changed/i);
    install("example", "1.0.1", "MIT");
    expect(() => check("offline")).not.toThrow();
    for (const license of [undefined, "UNKNOWN"]) {
      install("example", "1.0.1", license);
      expect(() => check()).toThrow(/license of example@1.0.1/i);
    }
    lock("new-package", "2.0.0");
    install("new-package", "2.0.0", "ISC");
    expect(() => check("offline")).not.toThrow();
    lock("example", "1.0.0");
    install("example", "1.0.0", "MIT");
    expect(() => check("offline")).not.toThrow();
    expect(readFileSync(join(cwd, "docs/npm-packages.tsv"), "utf8")).toBe(inventory);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
