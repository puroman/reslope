/** Starts the app that the .deb has installed on this computer, on a system that lets only programs with a profile open namespaces. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { it } from "node:test";

it("starts the installed app inside Chromium's own sandbox", async () => {
  assert.equal(readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim(), "1", "This system lets every program open namespaces");
  const profile = mkdtempSync("/tmp/reslope-");
  // No test uses the real keychain.
  const app = spawn("reslope", ["--user-data-dir=" + profile, "--password-store=basic"], { stdio: "inherit", env: { ...process.env, TMPDIR: profile, XDG_RUNTIME_DIR: profile } }), gone = once(app, "exit");
  try {
    const page = () => execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" }).split("\n").find(line => line.includes("--type=renderer") && line.includes(profile))?.trim().split(" ")[0];
    let found: string | undefined;
    for (const end = Date.now() + 30_000; !(found = page()); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, "There is no page");
    assert.equal(readFileSync(`/proc/${app.pid}/attr/current`, "utf8").trim(), "reslope (unconfined)");
    // Outside of a namespace there are all users, and inside only this one.
    assert.equal(readFileSync(`/proc/${found}/uid_map`, "utf8").trim().split(/\s+/)[2], "1");
    app.kill();
    assert.deepEqual(await gone, [0, null]);
  } finally {
    app.kill("SIGKILL");
    rmSync(profile, { recursive: true, force: true });
  }
});
