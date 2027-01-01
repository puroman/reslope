import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createLibrary } from "../src/local/library";
import { pretend } from "./local-programs.mts";
import { createLog } from "../src/local/log";
import { firstLine, run } from "../src/local/programs";
import { reasons } from "../src/local/reasons";
import { spaceOf } from "../src/local/space";
import { Ended, watch, type LocalState, type Run, type Start } from "../src/local/watch";

const pause = (ms: number) => new Promise(done => setTimeout(done, ms));

/** A library whose programs do what the test says. Each start waits for `up` or `fail`. */
function fake(options: { pauses?: number[]; steady?: number; rival?: number; usual?: { start: number; stop: number } } = {}) {
  const states: LocalState[] = [], said: string[] = [];
  const starts: { up(address?: string): void; fail(reason: Ended["reason"]): void; end(reason: Ended["reason"]): void; signal: AbortSignal }[] = [];
  let running = 0, stops = 0;
  const start: Start = (progress, signal) => new Promise<Run>((done, failed) => {
    assert.equal(running, 0, "Two at once");
    running++;
    progress("folder", starts.length === 0);
    let end!: (ended: Ended) => void;
    const ended = new Promise<Ended>(done => { end = done; }), quit = () => gone(signal.reason);
    const gone = (error: unknown) => { signal.removeEventListener("abort", quit); running--; failed(error); };
    signal.addEventListener("abort", quit);
    starts.push({
      signal,
      up(address = "http://a.localhost:1") {
        signal.removeEventListener("abort", quit);
        done({ address, ended, async stop() { await pause(1); running = 0; stops++; } });
      },
      fail: reason => gone(new Ended(reason, "It failed: " + reason)),
      end: reason => end(new Ended(reason, "It ended: " + reason)),
    });
  });
  const local = watch(start, { say: text => said.push(text), changed: () => states.push(local.state()), pauses: [1, 1, 1], rival: 0, ...options });
  const started = async (count: number) => { for (const end = Date.now() + 2000; starts.length < count; await pause(1)) assert.ok(Date.now() < end, `Start ${count} did not come`); return starts[count - 1]; };
  const is = async (what: LocalState["is"]) => { for (const end = Date.now() + 2000; local.state().is !== what; await pause(1)) assert.ok(Date.now() < end, `${what}, not ${local.state().is}`); return local.state(); };
  return { local, states, said, starts, started, is, running: () => running, stops: () => stops };
}

it("says what a folder takes on the disk and what is free there", async () => {
  const folder = mkdtempSync(join(tmpdir(), "reslope-space-"));
  try {
    mkdirSync(join(folder, "a/b"), { recursive: true });
    writeFileSync(join(folder, "a/b/large"), Buffer.alloc(1_000_000, 1));
    writeFileSync(join(folder, "small"), "x");
    const { used, free } = await spaceOf(folder);
    assert.ok(used! >= 1_000_000 && used! < 1_200_000 && free! > 0, `${used} ${free}`);
  } finally { rmSync(folder, { recursive: true, force: true }); }
  // Nobody can say what is free where nothing is.
  assert.deepEqual(await spaceOf(join(folder, "gone")), { used: 0, free: undefined });
});

it("counts what stays while files and folders come and go, and says no sum if it cannot read a folder", async () => {
  const folder = mkdtempSync(join(tmpdir(), "reslope-space-")), locked = join(folder, "locked");
  try {
    writeFileSync(join(folder, "large"), Buffer.alloc(5_000_000, 1));
    let going = true;
    const busy = (async () => {
      for (let turn = 0; going; turn = (turn + 1) % 20) {
        await mkdir(join(folder, "new" + turn, "deep"), { recursive: true });
        await writeFile(join(folder, "new" + turn, "deep/file"), "1");
        await rm(join(folder, "new" + (turn + 10) % 20), { recursive: true, force: true });
      }
    })();
    const counts: (number | undefined)[] = [];
    for (let count = 0; count < 100; count++) counts.push((await spaceOf(folder)).used);
    going = false;
    await busy;
    assert.deepEqual(counts.filter(used => !(used! >= 5_000_000 && used! < 6_000_000)), []);
    mkdirSync(locked, { mode: 0 });
    // The administrator of Linux can read everything.
    if (process.getuid!()) assert.equal((await spaceOf(folder)).used, undefined);
    assert.ok((await spaceOf(folder)).free! > 0);
  } finally {
    if (existsSync(locked)) chmodSync(locked, 0o700);
    rmSync(folder, { recursive: true, force: true });
  }
});

it("starts, runs and stops", async () => {
  const { local, states, started, is, running, stops } = fake();
  assert.deepEqual(local.state(), { is: "off" });
  void local.start();
  (await started(1)).up("http://b.localhost:2");
  const state = await is("running");
  assert.ok(state.is === "running" && state.address === "http://b.localhost:2" && Date.now() - state.since < 1000);
  await local.stop();
  assert.deepEqual([states.map(({ is }) => is), running(), stops()], [["starting", "starting", "running", "off"], 0, 1]);
});

it("restarts three times and then stays stopped, and a restart by the person begins again", async () => {
  const { local, states, said, started, is, starts } = fake();
  void local.start();
  (await started(1)).up();
  await is("running");
  starts[0].end("failed");
  for (const count of [2, 3, 4]) (await started(count)).fail("disk-full");
  const stopped = await is("stopped");
  assert.ok(stopped.is === "stopped" && Date.now() - stopped.at < 1000);
  assert.deepEqual([stopped.reason, stopped.restarts], ["disk-full", 3]);
  assert.deepEqual([...new Set(states.map(state => state.is === "starting" ? state.restart : state.is))], [0, "running", 1, 2, 3, "stopped"]);
  assert.deepEqual(said, ["It ended: failed", "Restart 1 of 3", "It failed: disk-full", "Restart 2 of 3", "It failed: disk-full", "Restart 3 of 3", "It failed: disk-full", "Stopped. " + reasons["disk-full"]]);
  await pause(20);
  assert.equal(starts.length, 4);

  void local.start();
  (await started(5)).fail("failed");
  (await started(6)).up();
  await is("running");
  await local.stop();
});

it("says when a start or a stop takes long, and ends neither for it", async () => {
  const usual = { start: 60, stop: 20 }, { local, started, is, states } = fake({ usual }), slow = () => { const state = local.state(); return state.is === "starting" ? state.slow : state.is; };
  void local.start();
  const first = await started(1);
  assert.equal(slow(), undefined);
  await pause(100);
  assert.deepEqual([slow(), first.signal.aborted], ["start", false]);
  // The person starts it again, and the new start has its whole time.
  void local.start();
  assert.equal(slow(), undefined);
  (await started(2)).fail("failed");
  await started(3);
  assert.equal(slow(), undefined);
  await pause(100);
  assert.equal(slow(), "start");
  // Nothing about it is left once the library runs, also not for the next time.
  (await started(3)).up();
  await is("running");
  await pause(100);
  assert.equal(slow(), "running");
  await local.stop();
  assert.ok(states.every(state => state.is !== "starting" || state.slow !== "stop"));

  let stopped!: () => void;
  const other = watch(async () => ({ address: "http://a.localhost:1", ended: new Promise<Ended>(() => {}), stop: () => new Promise<void>(done => { stopped = done; }) }), { say: () => {}, changed: () => {}, usual });
  void other.start();
  await pause(5);
  void other.start();
  await pause(40);
  assert.deepEqual(other.state(), { is: "starting", first: false, step: "folder", restart: 0, slow: "stop" });
  stopped();
  await pause(5);
  assert.equal(other.state().is, "running");
  const end = other.stop();
  await pause(1);
  stopped();
  await end;
});

it("waits longer before each restart", async () => {
  const { local, started, is } = fake({ pauses: [10, 60, 160] }), at: number[] = [];
  void local.start();
  for (const count of [1, 2, 3, 4]) {
    const start = await started(count);
    at.push(Date.now());
    start.fail("failed");
  }
  await is("stopped");
  [10, 60, 160].forEach((ms, index) => assert.ok(at[index + 1] - at[index] >= ms - 2, String(at)));
});

it("does not try again what cannot change by itself", async () => {
  for (const reason of ["in-use", "newer", "parts"] as const) {
    const { local, started, is, starts } = fake();
    void local.start();
    (await started(1)).fail(reason);
    const stopped = await is("stopped");
    assert.deepEqual(stopped.is === "stopped" && [stopped.reason, stopped.restarts], [reason, 0]);
    await pause(10);
    assert.equal(starts.length, 1);
  }
});

it("passes on what the person has chosen about the copy, only with that start", async () => {
  const heard: unknown[] = [], local = watch(async (_progress, _signal, choice) => {
    heard.push(choice);
    throw Object.assign(new Ended(choice === "put-back" ? "put-back" : "no-copy", "No"), { before: "0.3.9" });
  }, { say: () => {}, changed: () => {} });
  for (const choice of ["no-copy", "put-back", undefined] as const) {
    await local.start(choice);
    const state = local.state();
    assert.ok(state.is === "stopped" && state.restarts === 0 && state.before === "0.3.9");
  }
  assert.deepEqual(heard, ["no-copy", "put-back", undefined]);
});

it("waits for another app that may still be ending, without counting it as a failure", async () => {
  const { local, states, started, is } = fake({ rival: 500 });
  void local.start();
  (await started(1)).fail("in-use");
  (await started(2)).fail("in-use");
  (await started(3)).up();
  await is("running");
  assert.ok(states.every(state => state.is === "running" || state.is === "starting" && state.restart === 0), JSON.stringify(states));
  await local.stop();

  const other = fake({ rival: 300 });
  void other.local.start();
  for (let count = 1; other.local.state().is !== "stopped"; count++) {
    (await other.started(count)).fail("in-use");
    await pause(250);
  }
  const stopped = other.local.state();
  assert.deepEqual(stopped.is === "stopped" && [stopped.reason, stopped.restarts, other.starts.length], ["in-use", 0, 3]);
});

it("counts a restart also when the library ran for a moment", async () => {
  const { local, started, is, starts } = fake();
  void local.start();
  for (let count = 1; count <= 4; count++) {
    (await started(count)).up();
    await is("running");
    starts[count - 1].end("failed");
  }
  const stopped = await is("stopped");
  assert.deepEqual(stopped.is === "stopped" && [stopped.restarts, starts.length], [3, 4]);
});

it("counts from the first restart again after a good while", async () => {
  const { local, started, is, starts } = fake({ steady: 20 });
  void local.start();
  for (let count = 1; count <= 6; count++) {
    (await started(count)).up();
    await is("running");
    await pause(25);
    starts[count - 1].end("failed");
  }
  (await started(7)).up();
  assert.equal((await is("running")).is, "running");
  await local.stop();
});

it("waits for its own programs that are still ending, also after the library ran for long", async () => {
  const { local, started, is, starts } = fake({ rival: 300 });
  void local.start();
  (await started(1)).up();
  await is("running");
  await pause(350);
  starts[0].end("failed");
  (await started(2)).fail("in-use");
  (await started(3)).up();
  await is("running");
  await local.stop();
});

it("takes the reason from what a program says, and after it was ready only a full disk", async t => {
  const folder = mkdtempSync(join(tmpdir(), "reslope-programs-")), log = createLog(join(folder, "log.txt"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  async function reason(words: string, ready: boolean) {
    const script = `${ready ? 'require("fs").writeSync(3, "ready\\n");' : ""} console.error(${JSON.stringify(words)}); setTimeout(() => process.exit(1), 50)`;
    const program = run("web", log, process.execPath, ["-e", script], { env: {} });
    if (ready) await firstLine(program, program.child.stdio[3]);
    return (await program.failure).reason;
  }
  // All at once, because one after the other they need a good part of the time limit.
  await Promise.all([
    ["Cannot find module '@hyzyla/pdfium'", "parts", "failed"], ["Another Reslope server is using this library", "in-use", "failed"],
    ["A newer version of Reslope has used this library", "newer", "failed"], ["No space left on device", "disk-full", "disk-full"],
    ["Could not initialize PostgreSQL (53100).", "disk-full", "disk-full"], ["Tide table", "failed", "failed"],
  ].map(async ([words, before, after]) => assert.deepEqual(await Promise.all([reason(words!, false), reason(words!, true)]), [before, after], words)));
  await log.written();
});

it("stops in every state, and starts nothing after it", async () => {
  for (const when of ["starting", "running", "before a restart", "stopped"]) {
    const { local, started, is, starts, running } = fake({ pauses: when === "stopped" ? [] : [5000] });
    void local.start();
    const first = await started(1);
    if (when === "running") { first.up(); await is("running"); }
    if (when === "before a restart" || when === "stopped") first.fail("failed");
    if (when === "stopped") await is("stopped");
    await pause(5);
    const begin = Date.now();
    await local.stop();
    assert.ok(Date.now() - begin < 1000, when);
    await pause(10);
    assert.deepEqual([local.state().is, starts.length, running()], ["off", 1, 0], when);
  }
});

it("never runs two at once, however often the person restarts", async () => {
  const { local, started, is, running } = fake();
  void local.start();
  (await started(1)).up();
  await is("running");
  for (let count = 0; count < 5; count++) void local.start();
  assert.equal(local.state().is, "starting");
  (await started(2)).up("http://c.localhost:3");
  const state = await is("running");
  assert.equal(state.is === "running" && state.address, "http://c.localhost:3");
  assert.equal(running(), 1);
  await local.stop();
});

it("keeps one log file for this user, in lines, with a limit", async t => {
  const folder = mkdtempSync(join(tmpdir(), "reslope-log-")), path = join(folder, "log.txt");
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const log = createLog(path, 2000), lines = () => readFileSync(path, "utf8").trimEnd().split("\n");
  log.write("app", "Starting");
  log.write("db", "one\n\n  two\u001b[31m \n");
  await log.written();
  assert.deepEqual(lines().map(line => line.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/, "")), ["  app  Starting", "  db   one", "  db   two [31m"]);
  assert.equal(statSync(path).mode & 0o077, 0);
  for (let count = 0; count < 200; count++) {
    log.write("web", "line " + count);
    if (count % 7 === 0) await log.written();
  }
  log.write("web", "x".repeat(5000));
  await log.written();
  assert.ok(statSync(path).size <= 2000);
  assert.equal(statSync(path).mode & 0o077, 0);
  assert.match(lines()[0], /^\d{4}-.*  web  line \d+$/);
  assert.match(lines().at(-2)!, /line 199$/);
  assert.match(lines().at(-1)!, /  x{500}$/);
  // A log that cannot be written stops nothing.
  const lost = createLog(join(folder, "nowhere/log.txt"));
  lost.write("app", "Starting");
  await lost.written();
});

it("keeps links out of a library copy and refuses to restore over a link", async () => {
  const root = mkdtempSync(join(tmpdir(), "reslope-links-")), parts = join(root, "parts"), folder = join(root, "library");
  const data = join(folder, "database-18"), copy = data + ".before-update", opened = join(folder, "opened-by.json");
  const log = createLog(join(root, "log"));
  try {
    pretend(parts);
    const start = createLibrary({ parts, folder, log, open: async () => {} });
    mkdirSync(join(data, "base/1"), { recursive: true });
    writeFileSync(opened, JSON.stringify({ release: "0.9.0" }));
    writeFileSync(join(parts, "fail-server"), "Stop");
    symlinkSync(root, join(data, "base/1/linked"));
    await assert.rejects(start(() => {}, new AbortController().signal), { reason: "linked" });
    assert.equal(existsSync(copy), false);
    renameSync(data, data + ".elsewhere");
    symlinkSync(data + ".elsewhere", data);
    mkdirSync(copy);
    writeFileSync(opened, JSON.stringify({ release: "0.9.0", copy: true }));
    await assert.rejects(start(() => {}, new AbortController().signal, "put-back"), { reason: "linked-restore" });
    assert.ok(existsSync(copy) && existsSync(join(data, "base/1/linked")));
  } finally {
    await log.written();
    rmSync(root, { recursive: true, force: true });
  }
});
