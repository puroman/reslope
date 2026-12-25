/** Runs a library in the built app, with the real parts from pack.mjs. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import electron from "electron";
import { build } from "../build.mjs";

const profile = mkdtempSync(join(tmpdir(), "reslope-local-")), path = join(profile, "this-computer.log");
const log = () => existsSync(path) ? readFileSync(path, "utf8") : "";
before(build);
after(() => rmSync(profile, { recursive: true, force: true }));

/** Starts the app, asks the library who is signed in, and quits. */
async function visit() {
  const begin = log().length, app = spawn(String(electron), [join(import.meta.dirname, "../test/app.mjs"), "--user-data-dir=" + profile, "--local-parts=" + join(import.meta.dirname, "dist/local")],
    { stdio: ["inherit", "inherit", "inherit", "ipc"] }), gone = once(app, "exit"), said = () => log().slice(begin);
  try {
    let address: string | undefined;
    for (const end = Date.now() + 30_000; !(address = /Running at (\S+),/.exec(said())?.[1]); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, said());
    const answer = new Promise<{ result?: { user: object | null }; error?: string }>(done => app.on("message", (message: { id?: number }) => { if (message.id) done(message); }));
    app.send([1, "askLibrary", address + "/api/v1/auth/me"]);
    const message = await answer;
    assert.ok(message.result?.user, JSON.stringify(message));
    app.kill();
    assert.deepEqual(await gone, [0, null]);
    assert.match(said(), /Stopped after \d+ ms\n$/);
    return address;
  } finally { app.kill("SIGKILL"); }
}

it("opens the library in a browser session of its own, and quits only when it has stopped", { timeout: 60_000 }, async () => {
  const address = await visit(), callers: string[] = [];
  // Chromium knows two addresses for such a name and tries ::1 first. Whoever answers there must not get the proof.
  const other = createServer(socket => { callers.push("called"); socket.destroy(); }).listen(Number(new URL(address).port), "::1");
  await once(other, "listening");
  try { assert.equal(await visit(), address); } finally { other.close(); }
  assert.deepEqual(callers, []);
});
