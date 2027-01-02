import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { checkPolicy, loadPolicy, parseLicense } from "../scripts/license-policy.mjs";

const pack = (license: string, name = "example", recorded = false) => ({ name, version: "1.0.0", license, scope: "workspace", recorded });
const exception = (name: string, license: string) => ({ package: name, license, reason: "Test.", issue: "https://github.com/puroman/reslope/issues/1" });
const policy = (...exceptions: ReturnType<typeof exception>[]) =>
  ({ allowed: ["MIT", "Apache-2.0", "ISC"], declared: [] as { package: string; version: string; license: string; source: string }[], exceptionLimit: exceptions.length, exceptions });
const codes = (packages: ReturnType<typeof pack>[], rules = policy()) => checkPolicy(packages, rules).map(({ code }) => code);

test("SPDX expressions respect AND, OR and parentheses", () => {
  expect(parseLicense("MIT OR ISC AND GPL-3.0")).toEqual({ operator: "OR", parts: ["MIT", { operator: "AND", parts: ["ISC", "GPL-3.0"] }] });
  for (const license of ["MIT", "(MIT)", "MIT OR GPL-3.0-only", "GPL-3.0-only OR MIT", "MIT AND ISC", "(MIT OR GPL-2.0) AND (ISC OR GPL-3.0)",
    "MIT OR ISC AND GPL-3.0", "((MIT AND (ISC)))"]) expect(codes([pack(license)]), license).toEqual([]);
  for (const license of ["GPL-3.0-only", "MIT AND GPL-3.0-only", "(MIT OR ISC) AND GPL-3.0", "GPL-2.0 OR GPL-3.0", "UNLICENSED", "UNKNOWN", "mit", "MIT+",
    "Apache-2.0 WITH LLVM-exception"]) expect(codes([pack(license)]), license).toEqual(["license-not-allowed"]);
  for (const license of ["", "  ", "()", "(MIT", "MIT)", "MIT OR", "AND MIT", "MIT ISC", "MIT or ISC", "MIT OR (", "MIT/ISC", "MIT WITH", "SEE LICENSE IN LICENSE.md", "MIT, ISC"])
    expect(codes([pack(license)]), license).toEqual(["license-unreadable"]);
});

test("exceptions need the package and the license, and stop working when unused", () => {
  const sharp = policy(exception("@img/sharp-win32-*", "LGPL-3.0-or-later"));
  const win = (license: string) => pack(license, "@img/sharp-win32-x64");
  expect(codes([win("Apache-2.0 AND LGPL-3.0-or-later")], sharp)).toEqual([]);
  expect(codes([win("LGPL-3.0-or-later"), pack("LGPL-3.0-or-later")], sharp)).toEqual(["license-not-allowed"]);
  for (const license of ["GPL-3.0-or-later", "LGPL-3.0-only", "LGPL-3.0-or-later AND GPL-3.0-or-later"])
    expect(codes([win(license)], sharp), license).toEqual(["license-not-allowed", "exception-stale"]);
  for (const packages of [[], [win("MIT")], [win("MIT OR LGPL-3.0-or-later")]]) expect(codes(packages, sharp)).toEqual(["exception-stale"]);
  expect(codes([pack("MPL-2.0", "lightningcss-x")], policy(exception("lightningcss", "MPL-2.0")))).toEqual(["license-not-allowed", "exception-stale"]);
});

test("the exception count is pinned in both directions", () => {
  const rules = policy(exception("example", "MPL-2.0"));
  for (const exceptionLimit of [0, 2, undefined, "1"]) expect(codes([pack("MPL-2.0")], { ...rules, exceptionLimit: exceptionLimit as number })).toEqual(["exception-count"]);
  expect(codes([pack("MPL-2.0")], rules)).toEqual([]);
});

test("recorded licenses must still be needed", () => {
  const rules = { ...policy(), declared: [{ package: "example", version: "1.0.0", license: "MIT", source: "https://example.org" }] };
  expect(codes([pack("MIT", "example", true)], rules)).toEqual([]);
  expect(codes([pack("MIT")], rules)).toEqual(["declared-stale"]);
});

test("the checked-in policy is exact, and incomplete or broad entries are refused", () => {
  const { allowed, declared, exceptions, exceptionLimit } = loadPolicy();
  expect(allowed).toEqual(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "Unlicense", "CC0-1.0", "Apache-2.0", "BlueOak-1.0.0", "MIT-0", "Python-2.0"]);
  expect(declared.map((entry: { package: string; version: string }) => entry.package + "@" + entry.version)).toEqual(["svg-tags@1.0.0"]);
  expect(exceptions).toHaveLength(exceptionLimit);
  const good = exception("example", "MPL-2.0");
  const load = (entry: object) => () => loadPolicy((path: string) => path.includes("exceptions") ? [entry] : policy(good));
  expect(load(good)).not.toThrow();
  for (const change of [{ package: "*" }, { package: "@img/*-x" }, { license: "MPL-2.0 OR GPL-3.0" }, { reason: "" }, { issue: "https://example.org/1" }, { extra: "x" }])
    expect(load({ ...good, ...change }), JSON.stringify(change)).toThrow(/Check this entry/);
});

/** A small repository with the real scripts. Each package is [name, license]. */
function fixture(packages: [string, string | undefined][], recorded = packages) {
  const cwd = mkdtempSync(join(tmpdir(), "license-policy-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ["scripts", "cli", "docs", "config", ".githooks"]) mkdirSync(join(cwd, dir));
  for (const file of ["scripts/check-licenses.mjs", "scripts/package-inventory.mjs", "scripts/license-policy.mts", ".githooks/pre-commit"]) copyFileSync(file, join(cwd, file));
  const write = (file: string, text: string) => writeFileSync(join(cwd, file), text);
  write("config/license-policy.json", '{"allowed":["MIT"],"declared":[],"exceptionLimit":0}');
  write("config/license-exceptions.json", "[]");
  write("bun.lock", JSON.stringify({ lockfileVersion: 1, workspaces: {}, packages: Object.fromEntries(packages.map(([name]) => [name, [name + "@1.0.0", "", {}]])) }));
  write("cli/bun.lock", '{"lockfileVersion":1,"workspaces":{},"packages":{}}');
  write("docs/npm-packages.tsv", ["Package\tVersion\tDeclared license\tLockfile", ...recorded.map(([name, license]) => `${name}\t1.0.0\t${license ?? ""}\tworkspace`).sort(), ""].join("\n"));
  for (const [name, license] of packages) {
    mkdirSync(join(cwd, "node_modules", name), { recursive: true });
    write(`node_modules/${name}/package.json`, JSON.stringify({ name, version: "1.0.0", license }));
  }
  // The registry knows every package as GPL, so a lookup cannot hide behind the recorded license.
  write("registry.js", 'globalThis.fetch = async () => Response.json({ license: "GPL-3.0-only" }, { status: process.env.OFFLINE ? 503 : 200 });');
  const run = (command: string, args: string[], env = {}) => spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, PR_BASE_SHA: "", PR_HEAD_SHA: "", ...env } });
  const check = (env = {}) => run(process.execPath, ["--preload", "./registry.js", "scripts/check-licenses.mjs"], { BUN_OPTIONS: "--preload ./registry.js", ...env });
  return { cwd, write, run, check };
}
const lines = (text: string) => text.trim().split("\n").map(line => JSON.parse(line));

test("check:licenses fails on a GPL package with one JSON object per violation", () => {
  const { status, stderr } = fixture([["good", "MIT"], ["gpl-example", "GPL-3.0-only"], ["empty-example", undefined]]).check();
  expect(status).toBe(1);
  expect(lines(stderr)).toEqual([
    { code: "license-unreadable", package: "empty-example@1.0.0", license: "", scope: "workspace", action: expect.stringContaining("source link") },
    { code: "license-not-allowed", package: "gpl-example@1.0.0", license: "GPL-3.0-only", scope: "workspace", action: expect.stringContaining("Use another package") },
  ]);
});

test("an edited or old inventory cannot hide a license", () => {
  const edited = fixture([["gpl-example", "GPL-3.0-only"]], [["gpl-example", "MIT"]]);
  const expected = ["license-not-allowed", "inventory-stale"];
  expect(lines(edited.check().stderr).map(({ code }) => code)).toEqual(expected);
  // A build for another platform is not installed.
  rmSync(join(edited.cwd, "node_modules"), { recursive: true });
  expect(lines(edited.check().stderr).map(({ code }) => code)).toEqual(expected);
  const offline = edited.check({ OFFLINE: "1" });
  expect(offline.status).toBe(1);
  expect(lines(offline.stderr).map(({ code }) => code)).toEqual(["license-lookup-failed"]);
  expect(lines(fixture([["good", "MIT"]], []).check().stderr).map(({ code }) => code)).toEqual(["inventory-stale"]);
});

test("the pre-commit hook checks dependency commits only", () => {
  const { cwd, write, run } = fixture([["gpl-example", "GPL-3.0-only"]]);
  const git = (...args: string[]) => run("git", ["-c", "core.hooksPath=.githooks", "-c", "user.name=Pat", "-c", "user.email=pat@example.org", "-c", "commit.gpgSign=false", ...args],
    { PATH: join(process.execPath, "..") + ":" + process.env.PATH });
  const commit = (...files: string[]) => { git("add", ...files); return git("commit", "-sm", "Change"); };
  git("init", "-q");
  write("notes.md", "Notes");
  expect(commit("notes.md").status).toBe(0);
  for (const file of ["bun.lock", "cli/bun.lock", "config/license-policy.json", "config/license-exceptions.json", "docs/npm-packages.tsv"]) {
    const result = commit(file);
    expect(result.status, file).toBe(1);
    expect(lines(result.stderr)).toMatchObject([{ code: "license-not-allowed", package: "gpl-example@1.0.0" }]);
    git("reset", "-q");
  }
  write("cli/package.json", "{}");
  expect(commit("cli/package.json").status).toBe(1);
  // Allow the license, then leave part of the change out of the commit.
  write("config/license-policy.json", '{"allowed":["GPL-3.0-only"],"declared":[],"exceptionLimit":0}');
  expect(commit(".").status).toBe(0);
  write("config/license-policy.json", '{"allowed":["MIT"],"declared":[],"exceptionLimit":0}');
  git("add", ".");
  write("config/license-policy.json", readFileSync(join(cwd, "config/license-policy.json"), "utf8") + "\n");
  expect(lines(git("commit", "-sm", "Partial").stderr)).toMatchObject([{ code: "unstaged-changes" }]);
});
