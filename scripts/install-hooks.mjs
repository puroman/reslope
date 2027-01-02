import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Runs after `bun install` in the root folder. Git shares .git/hooks between worktrees, so the installed hook only calls
// the .githooks/pre-commit of the worktree that commits. It changes no git settings.
const shim = `#!/bin/sh
# Installed by bun install from scripts/install-hooks.mjs in Reslope.
if [ -x "$0.before-reslope" ]; then "$0.before-reslope" "$@" || exit $?; fi
hook="$(git rev-parse --show-toplevel)/.githooks/pre-commit"
[ ! -f "$hook" ] || exec sh "$hook"
`;
const root = resolve(import.meta.dirname, "..");
const git = (...args) => execFileSync("git", ["rev-parse", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const real = path => existsSync(path) ? realpathSync(path) : path;

function install() {
  const hooks = resolve(root, git("--git-path", "hooks"));
  if (real(hooks) === real(join(root, ".githooks"))) return;
  if (real(hooks) !== real(resolve(root, git("--git-common-dir"), "hooks")))
    throw new Error(`core.hooksPath is ${hooks}. Call .githooks/pre-commit from the pre-commit hook there.`);
  const hook = join(hooks, "pre-commit"), previous = hook + ".before-reslope", next = `${hook}.${process.pid}`;
  // lstat also sees a symbolic link whose target is gone.
  const found = lstatSync(hook, { throwIfNoEntry: false });
  const ours = found?.isFile() && readFileSync(hook, "utf8").includes("scripts/install-hooks.mjs in Reslope");
  if (found && !ours && lstatSync(previous, { throwIfNoEntry: false }))
    throw new Error(`${hook} and ${previous} both exist. Merge them into the second file, delete the first and run bun install again.`);
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(next, shim);
  chmodSync(next, 0o755);
  if (found && !ours) renameSync(hook, previous);
  renameSync(next, hook);
}

// CI checks licenses itself. Docker builds and source archives have no .git.
if (!process.env.CI && existsSync(join(root, ".git"))) {
  try {
    install();
  } catch (error) {
    console.warn("The pre-commit hook for dependency licenses is off. " + error.message);
  }
}
