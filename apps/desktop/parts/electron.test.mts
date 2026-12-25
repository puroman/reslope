/** Runs a library in the built app, with the real parts from pack.mjs. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { after, before, it } from "node:test";
import electron from "electron";
import { build } from "../build.mjs";

/** A short path, so that the sockets are in it too, and go with it. */
const profile = realpathSync(mkdtempSync("/tmp/reslope-")), path = join(profile, "this-computer.log");
const log = () => existsSync(path) ? readFileSync(path, "utf8") : "";
before(build);
after(() => rmSync(profile, { recursive: true, force: true }));

function open() {
  const app = spawn(String(electron), [join(import.meta.dirname, "../test/app.mjs"), "--user-data-dir=" + profile, "--local-parts=" + join(import.meta.dirname, "dist/local")], { stdio: ["inherit", "inherit", "inherit", "ipc"], env: { ...process.env, TMPDIR: profile, XDG_RUNTIME_DIR: profile } });
  return Object.assign(app, { gone: once(app, "exit") });
}
type App = ReturnType<typeof open>;

/** Starts the app and waits for the library. */
async function start() {
  const begin = log().length, app = open(), said = () => log().slice(begin);
  let address: string | undefined;
  for (const end = Date.now() + 30_000; !(address = /Running at (\S+),/.exec(said())?.[1]); await Bun.sleep(50)) assert.ok(Date.now() < end && app.exitCode === null, said());
  return { app, said, address };
}
let asked = 0;
function ask(app: App, ...values: unknown[]) {
  const id = ++asked, answer = new Promise<unknown>((done, failed) => app.on("message", (message: { id?: number; result?: unknown; error?: string }) => {
    if (message.id === id) message.error ? failed(new Error(message.error)) : done(message.result);
  }));
  app.send([id, ...values]);
  return answer;
}

it("opens the library in a browser session of its own, and quits only when it has stopped", async () => {
  async function visit() {
    const { app, said, address } = await start();
    try {
      assert.ok((await ask(app, "askLibrary", address + "/api/v1/auth/me") as { user: object | null }).user);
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
    while (await ask(app, "windows") !== 0) assert.ok(Date.now() - quit < 1000, "The window is still there");
    const second = open();
    try { assert.deepEqual(await second.gone, [0, null]); } finally { second.kill("SIGKILL"); }
    // Electron starts the app again when this one has ended.
    assert.deepEqual((await ask(app, "steps") as { step: string }[]).filter(({ step }) => step === "starts again").length, 1);
    assert.equal(app.exitCode, null);
    assert.deepEqual(await app.gone, [0, null]);
    assert.match(said(), /not a clean stop: the server ended with SIGKILL\n$/);
  } finally { app.kill("SIGKILL"); }
});
