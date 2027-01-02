import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

/** A clone with the real prepare script and a hook that only reports that it ran. */
function clone({ git: init = true } = {}) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "install-hooks-")));
  onTestFinished(() => rmSync(temp, { recursive: true, force: true }));
  const cwd = join(temp, "repo"), log = join(temp, "log");
  const write = (file: string, text: string, mode = 0o644) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
    chmodSync(join(cwd, file), mode);
  };
  const run = (command: string, args: string[], env = {}, folder = cwd) => spawnSync(command, args, { cwd: folder, encoding: "utf8", env: {
    ...process.env, CI: "", HOME: temp, XDG_CONFIG_HOME: temp, GIT_CONFIG_NOSYSTEM: "1", PATH: dirname(process.execPath) + ":" + process.env.PATH, ...env } });
  const git = (...args: string[]) => run("git", ["-c", "user.name=Pat", "-c", "user.email=pat@example.org", "-c", "commit.gpgSign=false", ...args]);
  const install = (env = {}) => {
    const result = run(process.execPath, ["install"], env);
    expect(result.status, result.stderr).toBe(0);
    return result.stdout + result.stderr;
  };
  const commit = (folder = cwd) => {
    writeFileSync(log, "");
    const { status } = git("-C", folder, "commit", "--allow-empty", "-qm", "Change");
    return { status, ran: readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
  };
  const { prepare } = JSON.parse(readFileSync("package.json", "utf8")).scripts;
  write("package.json", JSON.stringify({ name: "fixture", private: true, scripts: { prepare } }));
  write(".githooks/pre-commit", `echo reslope >> '${log}'\n`);
  mkdirSync(join(cwd, "scripts"));
  copyFileSync("scripts/install-hooks.mjs", join(cwd, "scripts/install-hooks.mjs"));
  if (init) { git("init", "-q"); git("add", "."); git("commit", "-qm", "Base"); }
  return { temp, cwd, log, write, run, git, install, commit };
}

test("bun install turns on the hook for every worktree and changes no settings", () => {
  const { temp, cwd, git, install, commit } = clone();
  const config = readFileSync(join(cwd, ".git/config"), "utf8");
  expect(commit().ran).toEqual([]);
  install();
  install();
  expect(commit()).toEqual({ status: 0, ran: ["reslope"] });
  expect(readdirSync(join(cwd, ".git/hooks")).filter(file => !file.endsWith(".sample"))).toEqual(["pre-commit"]);
  expect(readFileSync(join(cwd, ".git/config"), "utf8")).toBe(config);
  const tree = join(temp, "tree");
  git("worktree", "add", "-q", tree);
  expect(commit(tree)).toEqual({ status: 0, ran: ["reslope"] });
  // An older branch has no .githooks.
  rmSync(join(tree, ".githooks"), { recursive: true });
  expect(commit(tree)).toEqual({ status: 0, ran: [] });
});

test("bun install in a worktree turns on the shared hook", () => {
  const { temp, git, run, commit } = clone();
  const tree = join(temp, "tree");
  git("worktree", "add", "-q", tree);
  expect(run(process.execPath, ["install"], {}, tree).status).toBe(0);
  expect(commit(tree).ran).toEqual(["reslope"]);
  expect(commit().ran).toEqual(["reslope"]);
});

test("existing hooks keep running and can still stop a commit", () => {
  const { cwd, log, write, install, commit } = clone();
  const mine = (code: number) => `#!/bin/sh\necho mine >> '${log}'\nexit ${code}\n`;
  write(".git/hooks/pre-commit", mine(0), 0o755);
  write(".git/hooks/commit-msg", `#!/bin/sh\necho message >> '${log}'\n`, 0o755);
  install();
  install();
  expect(commit()).toEqual({ status: 0, ran: ["mine", "reslope", "message"] });
  write(".git/hooks/pre-commit.before-reslope", mine(3), 0o755);
  expect(commit()).toEqual({ status: 1, ran: ["mine"] });
  // Git ignores a hook that is not executable, and so does the installed one.
  write(".git/hooks/pre-commit.before-reslope", mine(3));
  expect(commit().ran).toEqual(["reslope", "message"]);
  // Another tool put its hook over the installed one. Neither file may be lost.
  write(".git/hooks/pre-commit", mine(0), 0o755);
  expect(install()).toContain("both exist");
  expect(readFileSync(join(cwd, ".git/hooks/pre-commit"), "utf8")).toBe(mine(0));
  expect(readFileSync(join(cwd, ".git/hooks/pre-commit.before-reslope"), "utf8")).toBe(mine(3));
});

test("a global core.hooksPath is left alone with a warning", () => {
  const { temp, cwd, install } = clone();
  const hooks = join(temp, "global-hooks"), settings = `[core]\n\thooksPath = ${hooks}\n`;
  mkdirSync(hooks);
  writeFileSync(join(temp, ".gitconfig"), settings);
  expect(install()).toContain("core.hooksPath is " + hooks);
  expect(readdirSync(hooks)).toEqual([]);
  expect(readFileSync(join(temp, ".gitconfig"), "utf8")).toBe(settings);
  expect(existsSync(join(cwd, ".git/hooks/pre-commit"))).toBe(false);
});

test("bun install succeeds without hooks in CI, without .git and with a broken .git", () => {
  const ci = clone();
  ci.install({ CI: "true" });
  expect(existsSync(join(ci.cwd, ".git/hooks/pre-commit"))).toBe(false);
  // The Docker build copies package.json without scripts. An outer repository must stay untouched.
  const plain = clone({ git: false });
  rmSync(join(plain.cwd, "scripts"), { recursive: true });
  plain.run("git", ["init", "-q"], {}, plain.temp);
  plain.install();
  expect(existsSync(join(plain.temp, ".git/hooks/pre-commit"))).toBe(false);
  // A worktree mounted into a container points to a folder that is not there.
  const broken = clone({ git: false });
  broken.write(".git", "gitdir: /missing\n");
  expect(broken.install()).toContain("hook for dependency licenses is off");
});

test("the repository's hook is executable", () => {
  expect(statSync(".githooks/pre-commit").mode & 0o111).toBeTruthy();
});
