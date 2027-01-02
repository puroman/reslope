/** Starts the app that was installed on this computer from the .deb or the disk image. It shows its window, so only the workflow does this. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";

const mac = process.platform === "darwin";

it("has the command of this version in a new terminal", async () => {
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../../../package.json"), "utf8"));
  // macOS gives it to this person, and Linux to everybody.
  if (mac) execFileSync("/Applications/Reslope.app/Contents/Resources/cli/bin/reslope", ["command-line", "on"]);
  const said = JSON.parse(execFileSync(mac ? "/Applications/Reslope.app/Contents/Resources/cli/bin/reslope" : "reslope", ["command-line"], { encoding: "utf8" }));
  assert.deepEqual([said.is, said.release], ["on", version]);
  assert.equal(execFileSync(said.path, ["--version"], { encoding: "utf8" }).trim(), version);
  if (said.found) assert.equal(execFileSync(process.env.SHELL || "/bin/sh", ["-lc", "reslope --version"], { encoding: "utf8" }).trim().split("\n").at(-1), version);
  if (!mac) return;
  execFileSync(said.program, ["command-line", "off"]);
  assert.ok(!existsSync(said.path));
});

it("starts the installed app inside Chromium's own sandbox, and quits", async () => {
  if (!mac) assert.equal(readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim(), "1", "This system lets every program open namespaces");
  const profile = realpathSync(mkdtempSync("/tmp/reslope-"));
  // It asks GitHub for no newer version.
  writeFileSync(join(profile, "updates.json"), `{ "on": false }`);
  // No test uses the real keychain.
  const app = spawn(mac ? "/Applications/Reslope.app/Contents/MacOS/Reslope" : "reslope-app", ["--user-data-dir=" + profile, mac ? "--use-mock-keychain" : "--password-store=basic"],
    { stdio: "inherit", env: { ...process.env, TMPDIR: profile, XDG_RUNTIME_DIR: profile } }), gone = once(app, "exit");
  try {
    const page = () => execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" }).split("\n").find(line => line.includes("--type=renderer") && line.includes(profile))?.trim();
    let found: string | undefined;
    for (const end = Date.now() + 30_000; !(found = page()); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, "There is no page");
    if (mac) assert.ok(!found.includes("--no-sandbox"), found);
    else {
      assert.equal(readFileSync(`/proc/${app.pid}/attr/current`, "utf8").trim(), "reslope (unconfined)");
      // Outside of a namespace there are all users, and inside only this one.
      assert.equal(readFileSync(`/proc/${found.split(" ")[0]}/uid_map`, "utf8").trim().split(/\s+/)[2], "1");
    }
    app.kill();
    assert.deepEqual(await gone, [0, null]);
  } finally {
    app.kill("SIGKILL");
    rmSync(profile, { recursive: true, force: true });
  }
});
