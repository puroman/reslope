/** Runs a library in the built app, with the real parts from pack.mjs. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { build } from "../build.mjs";
import { openApp, type App } from "./open-app.mts";

/** A short path, so that the sockets are in it too, and go with it. */
const profile = realpathSync(mkdtempSync("/tmp/reslope-")), path = join(profile, "this-computer.log");
const log = () => existsSync(path) ? readFileSync(path, "utf8") : "";
before(build);
after(() => rmSync(profile, { recursive: true, force: true }));

const open = () => openApp(profile, join(import.meta.dirname, "dist/local"));

/** Starts the app and waits for the library. The first time a person chooses it, and then it starts by itself. */
async function start() {
  const begin = log().length, app = open(), said = () => log().slice(begin);
  if (!begin) await choose(app);
  let address: string | undefined;
  for (const end = Date.now() + 30_000; !(address = /Running at (\S+),/.exec(said())?.[1]); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, said());
  return { app, said, address };
}
async function choose(app: App) {
  for (const end = Date.now() + 10_000; !await app.ask("run", 0, `!!document.querySelectorAll(".pick")[1]`).catch(() => false); await Bun.sleep(50)) assert.ok(Date.now() < end, "There is no library to choose");
  await app.ask("run", 0, `document.querySelectorAll(".pick")[1].click()`);
}

it("opens the library in a browser session of its own, and quits only when it has stopped", async () => {
  async function visit() {
    const { app, said, address } = await start();
    try {
      assert.ok((await app.ask("askLibrary", address + "/api/v1/auth/me") as { user: object | null }).user);
      // The real interface, for the library's person.
      for (const end = Date.now() + 15_000; (await app.ask<number[]>("order")).at(-1) !== 1; await Bun.sleep(50)) assert.ok(Date.now() < end, "The page is not there");
      assert.equal(new URL(await app.ask("address", 1)).origin, address);
      // What the app asks to say what is unread.
      assert.deepEqual((await app.ask<{ items: unknown[] }>("askLibrary", address + "/api/v1/notifications?unread=1")).items, []);
      app.kill();
      assert.deepEqual(await app.gone, [0, null]);
      assert.match(said(), /Stopped after \d+ ms\n$/);
      return address;
    } finally { app.kill("SIGKILL"); }
  }
  const address = await visit(), callers: string[] = [];
  // Chromium knows two addresses for such a name and tries ::1 first. Whoever answers there must not get the proof.
  const other = createServer(socket => { callers.push("called"); socket.destroy(); }).listen(Number(new URL(address).port), "::1");
  await once(other, "listening");
  try { assert.equal(await visit(), address); } finally { other.close(); }
  assert.deepEqual(callers, []);
});

it("closes the window at once when the library takes long to stop, and starts again after it when it is opened meanwhile", async () => {
  const { app, said } = await start();
  try {
    // The server stands still, so the library cannot stop until the app kills it.
    const server = Number(execFileSync("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n").find(line => line.trim().split(/\s+/)[1] === String(app.pid) && line.includes("local-server.mjs"))!.trim().split(/\s+/)[0]);
    process.kill(server, "SIGSTOP");
    const quit = Date.now();
    app.kill();
    while (await app.ask("windows") !== 0) assert.ok(Date.now() - quit < 1000, "The window is still there");
    const second = open();
    try { assert.deepEqual(await second.gone, [0, null]); } finally { second.kill("SIGKILL"); }
    // Electron starts the app again when this one has ended.
    assert.deepEqual((await app.ask("steps") as { step: string }[]).filter(({ step }) => step === "starts again").length, 1);
    assert.equal(app.exitCode, null);
    assert.deepEqual(await app.gone, [0, null]);
    assert.match(said(), /not a clean stop: the server ended with SIGKILL\n$/);
  } finally { app.kill("SIGKILL"); }
});
