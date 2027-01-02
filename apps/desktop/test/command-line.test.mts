import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { createCommandLine, staysThere, type Computer } from "../src/command-line/index.ts";

/** A computer in a folder. `looked` are the folders that its terminals look in. */
function fixture(platform: NodeJS.Platform) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "reslope-command-"))), home = join(root, "It's home"), data = join(root, "data"), asked: string[][] = [], looked: string[] = [];
  const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); chmodSync(path, 0o755); return path; };
  const program = put(join(root, "A $(pp) 'here'/cli/bin/reslope"), '#!/bin/sh\necho "app: $*"\n');
  const computer: Computer = { platform, home, data, program, folders: async () => looked, run: async (file, values) => {
    if (/osascript|powershell/.test(file)) { asked.push([file, ...values]); return ""; }
    return execFileSync(file, values, { encoding: "utf8" });
  } };
  return { root, home, data, program, looked, asked, put, computer, own: join(home, ".local/bin/reslope"), command: createCommandLine(computer), close: () => rmSync(root, { recursive: true, force: true }) };
}
const unix = { skip: process.platform === "win32" };

it("gives a Mac the command, follows the app to another place, and goes with it", unix, async () => {
  const { root, looked, own, command, computer, program, put, close } = fixture("darwin");
  try {
    looked.push(dirname(own));
    assert.deepEqual(await command.state(), { is: "off" });
    await command.start();
    assert.deepEqual(await command.state(), { is: "on", path: own, found: true });
    assert.equal(execFileSync(own, ["find", "a b"], { encoding: "utf8" }), "app: find a b\n");
    const moved = put(join(root, "moved/reslope"), "#!/bin/sh\necho moved\n");
    await createCommandLine({ ...computer, program: moved }).start();
    assert.equal(execFileSync(own, { encoding: "utf8" }), "moved\n");
    rmSync(moved);
    const { status, stderr } = spawnSync(own, { encoding: "utf8" });
    assert.deepEqual([status, stderr.includes(moved), existsSync(own)], [127, true, false]);
    assert.ok(existsSync(program));
  } finally { close(); }
});

it("stays off when the person has turned it off", unix, async () => {
  const { looked, own, command, data, close } = fixture("darwin");
  try {
    looked.push(dirname(own));
    await command.start();
    assert.deepEqual(await command.turn(false), { is: "off" });
    await command.start();
    assert.ok(!existsSync(own));
    assert.deepEqual(await command.turn(true), { is: "on", path: own, found: true });
    await command.remove();
    assert.deepEqual([existsSync(own), readFileSync(join(data, "command-line.json"), "utf8")], [false, `{"on":true}\n`]);
  } finally { close(); }
});

it("never changes a command from elsewhere, and says its version", unix, async () => {
  const { root, looked, own, command, put, close } = fixture("darwin");
  try {
    const text = "#!/bin/sh\necho 0.5.0\n", other = put(join(root, "bun/bin/reslope"), text);
    looked.push(dirname(own), dirname(other));
    for (const act of [command.start, () => command.turn(true), () => command.turn(false)]) {
      await act();
      assert.ok(!existsSync(own));
      assert.equal(readFileSync(other, "utf8"), text);
      assert.deepEqual(await command.state(), { is: "other", path: other, version: "0.5.0" });
    }
    // One that terminals do not find is not replaced either.
    looked.length = 0;
    put(own, text);
    await command.turn(true);
    await command.turn(false);
    assert.equal(readFileSync(own, "utf8"), text);
  } finally { close(); }
});

it("asks macOS only when the person wants the command where all terminals look", unix, async () => {
  const { own, command, asked, close } = fixture("darwin");
  try {
    await command.start();
    assert.deepEqual([await command.state(), asked], [{ is: "on", path: own, found: false }, []]);
    if (existsSync("/usr/local/bin/reslope")) return;
    await command.share();
    assert.equal(asked.length, 1);
    const parts = execFileSync("/bin/sh", ["-c", `mkdir() { printf '%s\\n' "$@"; }; cp() { mkdir "$@"; }; chmod() { mkdir "$@"; }; ` + asked[0].at(-1)], { encoding: "utf8" }).trim().split("\n");
    assert.deepEqual(parts, ["-p", "/usr/local/bin", own, "/usr/local/bin/reslope", "755", "/usr/local/bin/reslope"]);
  } finally { close(); }
});

it("leaves the command of a Linux package to its administrator", unix, async () => {
  const { root, home, looked, command, program, close } = fixture("linux");
  try {
    const path = join(root, "usr/bin/reslope");
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(program, path);
    looked.push(dirname(path));
    for (const act of [command.start, () => command.turn(false), command.remove]) {
      await act();
      assert.deepEqual(await command.state(), { is: "on", path, found: true, fixed: true });
    }
    assert.ok(!existsSync(home) || !readdirSync(home).length);
  } finally { close(); }
});

it("does not install the command of an app that is soon somewhere else", () => {
  assert.deepEqual(["/Volumes/Reslope/Reslope.app/x", "/private/var/folders/a/AppTranslocation/b/d/Reslope.app/x", "/Applications/Reslope.app/x"].map(staysThere), [false, false, true]);
});
