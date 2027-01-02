/** Runs a library with the real parts from pack.mjs, and ends the app and each program in every way. app.mts takes the place of the app, under Electron's Node.js. */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, symlinkSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, afterEach, before, it } from "node:test";
import type { LocalState } from "../src/local/watch";
import { pageFetch } from "./page-fetch.mts";
import { quietElectron } from "./quiet-electron.mts";

/** A short path, so that the sockets are in it too, and go with it. */
const temporary = realpathSync(mkdtempSync("/tmp/reslope-")), parts = join(import.meta.dirname, "dist/local");
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
/** How long a test waits for one thing. */
let patience = 20_000;
async function until<T>(ready: () => T, what: () => string, ms = patience) {
  for (const end = Date.now() + ms; ; await pause(10)) {
    const value = ready();
    if (value) return value;
    assert.ok(Date.now() < end, "Not in time: " + what());
  }
}
/** In a container nobody may collect a program that has ended, and then Linux still lists it, as a zombie. */
function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return process.platform !== "linux" || !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
  } catch { return false; }
}
/** When one program is killed, others end by themselves, sometimes before their turn. */
function kill(signal: NodeJS.Signals, ...pids: number[]) {
  for (const pid of pids) try { process.kill(pid, signal); } catch (error: any) { if (signal !== "SIGKILL" || error.code !== "ESRCH") throw error; }
}
/** Every program that a test has started, also those that lost their parent. */
const seen = new Set<number>();
function programs(app: number) {
  const list = spawnSync("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 1 << 26 }).stdout.split("\n").map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)!).filter(Boolean)
    .map(([, pid, parent, command]) => ({ pid: Number(pid), parent: Number(parent), command }));
  const below = (pid: number): typeof list => list.filter(({ parent }) => parent === pid).flatMap(child => [child, ...below(child.pid)]);
  const all = below(app), one = (words: string) => all.find(({ command }) => command.includes(words))?.pid ?? 0;
  for (const { pid } of all) seen.add(pid);
  const keeper = one("bin/keeper");
  return { all: all.map(({ pid }) => pid), keeper, database: all.find(({ parent }) => parent === keeper)?.pid ?? 0, server: one("local-server.mjs"), connection: one("reslope reslope [local]") };
}

const written = (data: string) => { try { return readFileSync(join(data, "log.txt"), "utf8"); } catch { return ""; } };
/** Starts the app on a folder. */
function open(data: string, { from = parts, pauses = "100,200,300", rival = 30_000 }: { from?: string; pauses?: string; rival?: number } = {}) {
  mkdirSync(data, { recursive: true });
  const earlier = written(data).length;
  const child = spawn(quietElectron(), [join(temporary, "app.mjs"), from, data, pauses, String(rival)], { env: { PATH: "/usr/bin:/bin", TMPDIR: temporary, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["pipe", "pipe", "pipe"] });
  const states: LocalState[] = [], proofs: string[] = [], pid = child.pid!;
  let cookie = "", errors = "", at = 0;
  seen.add(pid);
  child.stdin.on("error", () => {});
  child.stderr.on("data", text => { errors += text; });
  createInterface({ input: child.stdout }).on("line", line => {
    const said = JSON.parse(line);
    if (said.is) states.push(said);
    else { cookie = said.cookie; proofs.push(said.proof); }
  });
  /** What this app has said. The file goes on from one start to the next. */
  const log = () => written(data).slice(earlier);
  const app = {
    pid, states, proofs, log, programs: () => programs(pid),
    /** Waits for a line. The app writes them in the background, so a state can come before its line. Whatever must not be in the log is only certain after a quit. */
    logged: (line: RegExp) => until(() => line.test(log()), () => `${line}\n${log()}`),
    say: (word: string) => child.stdin.write(word + "\n"),
    state: () => states.at(-1),
    /** The next state like this, after those that an earlier call has found. */
    async next<Is extends LocalState["is"]>(is: Is, fits: (state: LocalState & { is: Is }) => boolean = () => true, ms?: number) {
      return until(() => {
        for (; at < states.length; at++) if (states[at].is === is && fits(states[at] as LocalState & { is: Is })) return states[at++] as LocalState & { is: Is };
      }, () => `${is}. ${JSON.stringify(states)}\n${errors}${log()}`, ms);
    },
    async ask(path: string, body?: object) {
      const { address } = app.state() as { address: string }, { host, port } = new URL(address);
      return pageFetch(`http://127.0.0.1:${port}/api/v1${path}`, { headers: { host, cookie, origin: address, "content-type": "application/json" }, ...body && { method: "POST", body: JSON.stringify(body) } });
    },
    /** After a first start the new tables still have to reach the disk. The app waits 15 s for that, and the keeper uses force after 20 s, so a slow disk is no fault before then. */
    async ended(ms = Math.max(patience, 30_000)) {
      await until(() => ![...seen].some(alive), () => `the end of ${[...seen].filter(alive)}\n${log()}`, ms);
      seen.clear();
    },
    async quit(ms?: number) {
      programs(pid);
      app.say("quit");
      await app.ended(ms);
    },
  };
  return app;
}
type App = ReturnType<typeof open>;

const data = join(temporary, "Data"), library = join(data, "My Library");
const pages: string[] = [];
/** One more page, and all pages before it are still there. */
async function intact(app: App) {
  const made = await app.ask("/artifacts", { mode: "paste", title: "Tide table", html: "<h1>Low water</h1>" });
  assert.equal(made.status, 200, app.log());
  pages.push((await made.json() as { slug: string }).slug);
  assert.deepEqual(await Promise.all(pages.map(async slug => (await app.ask(`/artifacts/${slug}`)).status)), pages.map(() => 200));
}
async function start(folder = data) {
  const app = open(folder), { address } = await app.next("running");
  return Object.assign(app, { address });
}

before(async () => {
  const { success, logs, outputs: [bundle] } = await Bun.build({ entrypoints: [join(import.meta.dirname, "app.mts")], target: "node" });
  assert.ok(success, logs.join("\n"));
  writeFileSync(join(temporary, "app.mjs"), await bundle.text());
});
/** After a test that failed. Only what this file has started is in the list. */
function endAll() {
  for (const pid of [...seen]) programs(pid);
  for (const pid of [...seen].filter(alive)) kill("SIGKILL", pid);
}
afterEach(() => {
  endAll();
  seen.clear();
});
after(() => rmSync(temporary, { recursive: true, force: true }));

let address: string;
it("makes a library that only this person can read, and keeps its address", async () => {
  const app = await start();
  address = app.address;
  assert.match(address, /^http:\/\/[0-9a-f]{8}\.reslope\.localhost:\d{5}$/);
  assert.deepEqual(app.states.slice(1).map(state => state.is === "starting" ? [state.step, state.first] : state.is), [["folder", true], ["database", true], ["library", true], "running"]);
  await intact(app);
  // The server gets its settings and nothing else, and Bun sends no crash reports.
  const { server } = app.programs();
  const env = process.platform === "linux" ? readFileSync(`/proc/${server}/environ`, "utf8").split("\0").filter(Boolean)
    : spawnSync("ps", ["-Eww", "-o", "command=", "-p", String(server)], { encoding: "utf8" }).stdout.trim().split(/ (?=[A-Z_]+=)/).slice(1);
  assert.ok(env.includes("DO_NOT_TRACK=1"), env.join("\n"));
  assert.deepEqual(env.map(pair => pair.split("=")[0]).filter(name => !name.startsWith("__")).sort(), ["BUN_RUNTIME_TRANSPILER_CACHE_PATH", "DO_NOT_TRACK", "LC_ALL", "NODE_ENV", "PATH",
    "RESLOPE_ARCHIVE_READER", "RESLOPE_DATABASE_URL", "RESLOPE_DATA_DIR", "RESLOPE_PUBLIC_URL", "TMPDIR", "TZ"]);
  assert.deepEqual(readdirSync(library).sort(), ["address.json", "database-18", "files", "opened-by.json", "running.json"]);
  for (const name of ["", "address.json", "running.json", "database-18", "files", "../log.txt"]) assert.equal(statSync(join(library, name)).mode & 0o077, 0, name);
  assert.equal((await app.ask("/feed")).status, 200);
  await app.quit();
  assert.match(app.log(), /Stopped after \d+ ms\n$/);
  assert.doesNotMatch(app.log(), /not a clean stop/);

  const next = await start();
  assert.equal(next.address, address);
  assert.ok(next.states.every(state => state.is !== "starting" || !state.first));
  await intact(next);
  await next.quit();
  for (const proof of [...app.proofs, ...next.proofs]) assert.ok(proof.length > 20 && !written(data).includes(proof));
});

it("leaves nothing running when the app is killed", async () => {
  const app = await start();
  app.programs();
  kill("SIGKILL", app.pid);
  await app.ended(5000);
  const next = await start();
  await intact(next);
  await next.quit();
});

for (const name of ["server", "database", "keeper"] as const) it(`starts again when the ${name} is killed`, async () => {
  const app = await start();
  await intact(app);
  kill("SIGKILL", app.programs()[name]);
  assert.equal((await app.next("starting")).restart, 1);
  assert.equal((await app.next("running")).address, address);
  await intact(app);
  await app.quit();
  assert.match(app.log(), /Restart 1 of 3/);
});

it("kills a server that hangs, and starts again", async () => {
  const app = await start(), { server } = app.programs();
  kill("SIGSTOP", server);
  app.say("start");
  await app.next("running");
  assert.ok(!alive(server));
  await app.logged(/The server hangs and is killed/);
  await intact(app);
  await app.quit();
});

it("goes on when one connection of the database is killed", async () => {
  const app = await start(), before = app.programs();
  kill("SIGKILL", before.connection);
  await until(() => app.log().split("terminating any other active server processes").length > 1, app.log);
  for (const end = Date.now() + 10_000; (await app.ask("/feed")).status !== 200; await pause(50)) assert.ok(Date.now() < end, app.log());
  await intact(app);
  const { keeper, server } = app.programs();
  assert.deepEqual([keeper, server, app.state()?.is], [before.keeper, before.server, "running"]);
  await app.quit();
});

it("goes on after everything was killed but the database", async () => {
  const app = await start();
  await intact(app);
  const { keeper, server, database } = app.programs();
  kill("SIGKILL", app.pid, keeper, server);
  await pause(300);
  assert.ok(alive(database));
  const next = await start();
  assert.ok(!alive(database));
  await intact(next);
  await next.quit();
});

it("does not touch a library that another app has open", async () => {
  const app = await start(), { all } = app.programs(), rival = open(data, { rival: 1000 }), stopped = await rival.next("stopped");
  assert.deepEqual([stopped.reason, stopped.restarts], ["in-use", 0]);
  await intact(app);
  assert.ok(all.every(alive));
  rival.say("quit");
  await until(() => !alive(rival.pid), () => "the end of the second app");
  await intact(app);
  await app.quit();
});

it("waits for an app that is still ending, also when that takes long", async () => {
  const app = await start(), { server, database } = app.programs();
  await intact(app);
  // The database stands still, as on a very busy computer.
  kill("SIGSTOP", database);
  app.say("quit");
  await until(() => !alive(server), app.log);
  const next = open(data);
  await next.next("starting", ({ step }) => step === "database");
  // The keeper of the second app gives up after 6 s.
  await until(() => next.log().includes("another app has this library open"), next.log);
  assert.equal(next.state()?.is, "starting");
  kill("SIGCONT", database);
  await next.next("running");
  assert.ok(next.states.every(state => state.is !== "stopped" && (state.is !== "starting" || state.restart === 0)), JSON.stringify(next.states));
  await intact(next);
  await next.quit();
});

it("loses nothing when the person starts it again while the database repairs itself", async () => {
  const app = await start();
  await intact(app);
  // Much that only the log of the database has, so that the repair takes a moment.
  const large = "<h1>Tides</h1>" + Array.from({ length: 60_000 }, () => crypto.randomUUID()).join(" ");
  for (let count = 0; count < 8; count++) {
    const made = await app.ask("/artifacts", { mode: "paste", title: "Large", html: large });
    assert.equal(made.status, 200, app.log());
    pages.push((await made.json() as { slug: string }).slug);
  }
  const { all } = app.programs();
  kill("SIGKILL", app.pid, ...all);
  await app.ended();
  const next = open(data);
  await next.logged(/automatic recovery in progress/);
  next.say("start");
  await next.next("running");
  assert.equal(next.log().split("The database is ready").length, 2, "The repair was over before: " + next.log());
  await intact(next);
  await next.quit();
});

it("quits in every state", async () => {
  const states: [string, (app: App) => Promise<unknown>][] = [
    ["at once", async () => {}],
    ["before the database", app => app.next("starting", ({ step }) => step === "database")],
    ["before the server", app => app.next("starting", ({ step }) => step === "library")],
    ["while the server starts", async app => { await app.next("starting", ({ step }) => step === "library"); await until(() => app.programs().server, () => "the server"); }],
    ["before a restart", async app => { await app.next("running"); kill("SIGKILL", app.programs().server); await app.next("starting", ({ restart }) => restart === 1); }],
  ];
  for (const [when, wait] of states) {
    const app = open(data, { pauses: "5000" });
    await wait(app);
    await app.quit();
    assert.equal(app.state()?.is, "off", when);
  }
  // A first start, at moments in the middle of making the database.
  for (const ms of [0, 100, 300, 600, 900]) {
    const folder = join(temporary, "First " + ms), app = open(folder);
    await app.next("starting", ({ step }) => step === "database");
    await pause(ms);
    await app.quit();
    assert.ok(readdirSync(join(folder, "My Library")).every(name => !name.includes(".new-")), String(ms));
    const next = await start(folder);
    await next.quit();
  }
  const app = await start();
  await intact(app);
  await app.quit();
});

it("clears a first start that was cut off by the end of the app", async () => {
  const folder = join(temporary, "Cut off"), app = open(folder);
  await until(() => existsSync(join(folder, "My Library")) && readdirSync(join(folder, "My Library")).some(name => name.includes(".new-")), app.log);
  await pause(150);
  app.programs();
  kill("SIGKILL", app.pid);
  const next = await start(folder);
  assert.deepEqual(readdirSync(join(folder, "My Library")).sort(), ["address.json", "database-18", "files", "opened-by.json", "running.json"]);
  await next.quit();
});

it("does not keep a database that is not whole, whatever its maker says", async () => {
  const folder = join(temporary, "Half"), liar = join(temporary, "liar"), postgres = join(liar, "postgres/bin/postgres");
  execFileSync("cp", [process.platform === "darwin" ? "-cR" : "-R", parts, liar]);
  renameSync(postgres, postgres + ".real");
  // Makes neither the role nor the database, and ends with 0.
  writeFileSync(postgres, '#!/bin/sh\nfor last; do :; done\n[ "$1 $last" = "--single postgres" ] && exec cat >/dev/null\nexec "$0.real" "$@"\n', { mode: 0o755 });
  const app = open(folder, { from: liar, pauses: "1" });
  assert.equal((await app.next("stopped")).reason, "failed", app.log());
  assert.deepEqual(readdirSync(join(folder, "My Library")), []);
  await app.quit();
  await (await start(folder)).quit();
});

it("says so when a quit did not wait for a database that an earlier start has left", async () => {
  const app = await start(), { keeper, server, database } = app.programs();
  kill("SIGKILL", app.pid, keeper, server);
  kill("SIGSTOP", database);
  const next = open(data);
  await next.next("starting", ({ step }) => step === "database");
  await until(() => next.programs().keeper, () => "the keeper");
  next.say("quit");
  await until(() => !alive(next.pid), next.log);
  assert.match(next.log(), /This was not a clean stop: the database was not ready yet, and an earlier one may still run\n$/);
  assert.ok(alive(database));
  kill("SIGCONT", database);
  const last = await start();
  await intact(last);
  await last.quit();
});

it("takes another port when a program has its own, and keeps that one", async () => {
  const taken = createServer().listen(Number(new URL(address).port), "127.0.0.1");
  await once(taken, "listening");
  const app = await start();
  taken.close();
  assert.notEqual(app.address, address);
  assert.equal(new URL(app.address).hostname, new URL(address).hostname);
  await app.quit();
  const next = await start();
  assert.equal(next.address, app.address);
  await next.quit();
});

it("does not open what it cannot open, and changes nothing in it", async () => {
  const database = join(library, "database-18"), away = join(temporary, "away");
  async function stops(reason: string, from?: string) {
    const before = readdirSync(library).sort(), app = open(data, { from, pauses: "1,1,1" });
    assert.equal((await app.next("stopped")).reason, reason);
    assert.deepEqual(readdirSync(library).sort(), before);
    await app.quit();
    return app;
  }
  mkdirSync(join(library, "database-19"));
  await stops("newer");
  rmSync(join(library, "database-19"), { recursive: true });
  renameSync(database, away);
  assert.match((await stops("failed")).log(), /The library has files, but no database-18/);
  renameSync(away, database);
  await stops("parts", join(temporary, "nowhere"));
  const broken = join(temporary, "broken");
  for (const lost of ["bin/keeper", "bin/bun", "postgres/bin/postgres", "server/app/local/local-server.mjs", "server/app/node_modules/sharp"]) {
    // Clones on a Mac, so this takes no space.
    execFileSync("cp", [process.platform === "darwin" ? "-cR" : "-R", parts, broken]);
    rmSync(join(broken, lost), { recursive: true });
    await stops("parts", broken);
    rmSync(broken, { recursive: true });
  }
  const app = await start();
  await intact(app);
  await app.quit();
});

/** The parts of another version. With `server`, that runs in place of the real one. */
function version(release: string, server?: string) {
  const other = join(temporary, release);
  execFileSync("cp", [process.platform === "darwin" ? "-cR" : "-R", parts, other]);
  writeFileSync(join(other, "version.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(parts, "version.json"), "utf8")), release }));
  if (server) writeFileSync(join(other, "server/app/local/local-server.mjs"), server);
  return other;
}
const whole = ["address.json", "database-18", "files", "opened-by.json"], withCopy = [...whole.slice(0, 2), "database-18.before-update", ...whole.slice(2)];
/** Without the file that is there only while the library runs. */
const inside = () => readdirSync(library).filter(name => name !== "running.json").sort(), { release } = JSON.parse(readFileSync(join(parts, "version.json"), "utf8"));

it("copies the database before a new version opens it, and puts the copy back if that one fails", async () => {
  await (await start()).quit();
  assert.deepEqual(inside(), whole);
  // Changes the database for good, as a new version does, and then does not start.
  const failing = version("9.0.0", `import { SQL } from "bun";
    const sql = new SQL(process.env.RESLOPE_DATABASE_URL, { max: 1 });
    await sql\`INSERT INTO applied_migrations(id,checksum,breaking,applied_at,baseline) SELECT '9999-next','x',1,0,id FROM schema_migrations ON CONFLICT DO NOTHING\`;
    await sql.close();
    console.error("It does not start");
    process.exit(1);`);
  const next = open(data, { from: failing, pauses: "1,1,1" }), stopped = await next.next("stopped");
  assert.deepEqual([stopped.reason, stopped.before, stopped.restarts], ["failed", release, 3], next.log());
  assert.ok(next.states.some(state => state.is === "starting" && state.step === "copy"));
  assert.deepEqual(inside(), withCopy);
  await next.quit();
  // Only one copy, from before the first try.
  assert.equal(next.log().split("Copied the database before the update").length, 2);
  const old = open(data), refused = await old.next("stopped");
  assert.deepEqual([refused.reason, refused.before], ["newer", release]);
  // The version that made the copy just goes on with it.
  old.say("put-back");
  await old.next("running");
  await intact(old);
  assert.deepEqual(inside(), whole);
  await old.quit();

  const again = open(data, { from: failing, pauses: "1" });
  await again.next("stopped");
  again.say("put-back");
  const back = await again.next("stopped");
  assert.deepEqual([back.reason, back.before], ["put-back", release]);
  assert.deepEqual(inside(), whole);
  await again.quit();
  const last = await start();
  await intact(last);
  await last.quit();
});

it("keeps the copy when nobody can read which version opened the library", async () => {
  // The one that changes the database for good.
  const next = open(data, { from: join(temporary, "9.0.0"), pauses: "1" });
  await next.next("stopped");
  for (const damaged of ["{", "{}", "null"]) {
    writeFileSync(join(library, "opened-by.json"), damaged);
    next.say("start");
    assert.equal((await next.next("stopped")).before, "", damaged);
  }
  await next.quit();
  assert.equal(next.log().split("Copied the database before the update").length, 2);
  const old = open(data);
  assert.equal((await old.next("stopped")).reason, "newer");
  old.say("put-back");
  assert.equal((await old.next("stopped")).reason, "put-back");
  old.say("start");
  await old.next("running");
  await intact(old);
  assert.deepEqual(inside(), whole);
  await old.quit();
});

it("does not count half a copy, and goes on when the app ended while the copy was put back", async () => {
  const half = join(library, "database-18.copy-abcdef");
  mkdirSync(half);
  // This one has the name of a whole copy, and no version has said that it is from now.
  mkdirSync(join(library, "database-18.before-update"));
  const next = open(data, { from: version("9.1.0") });
  await next.next("running");
  await intact(next);
  await next.logged(/Copied the database before the update/);
  assert.deepEqual(inside(), whole);
  await next.quit();
  // The database was away already, and the copy not yet in its place.
  renameSync(join(library, "database-18"), join(library, "database-18.before-update"));
  mkdirSync(half);
  const last = open(data, { from: join(temporary, "9.1.0") });
  await last.next("running");
  await intact(last);
  assert.deepEqual(inside(), whole);
  await last.quit();
  // It is the same version, so there is nothing to copy.
  assert.doesNotMatch(last.log(), /Copied the database/);
});

/** A version whose server does not start, until `repair` gives it the real one. */
function broken(release: string) {
  const from = version(release, "console.error('It does not start'); process.exit(1)"), server = "server/app/local/local-server.mjs";
  return { from, repair: () => writeFileSync(join(from, server), readFileSync(join(parts, server))) };
}

it("goes on when the old copy cannot be removed, and leaves no half copy that counts", async () => {
  const { from, repair } = broken("9.1.5"), next = open(data, { from, pauses: "1" });
  assert.notEqual((await next.next("stopped")).before, undefined);
  // Its files can be removed, and those in this folder not.
  chmodSync(join(library, "database-18.before-update/base"), 0o500);
  // The app goes through them by name, and this one comes after the one that stays.
  mkdirSync(join(library, "database-18.copy-~"));
  repair();
  next.say("start");
  await next.next("running");
  await intact(next);
  const left = () => inside().filter(name => !whole.includes(name));
  await until(() => next.log().includes("An old copy of the database is still there"), next.log);
  await until(() => left().length === 1, () => inside().join());
  assert.match(left()[0], /^database-18\.copy-\w+$/);
  await next.quit();
  chmodSync(join(library, left()[0], "base"), 0o700);
  const last = open(data, { from });
  await last.next("running");
  await until(() => !left().length, () => inside().join());
  await intact(last);
  await last.quit();
});

it("opens the library without a copy only when the person says so", async () => {
  // Nobody can read this file, and the database does not need it.
  const odd = join(library, "database-18/odd");
  writeFileSync(odd, "");
  chmodSync(odd, 0);
  const { from, repair } = broken("9.2.0"), next = open(data, { from, pauses: "1" }), stopped = await next.next("stopped");
  assert.deepEqual([stopped.reason, stopped.restarts, stopped.before], ["no-copy", 0, undefined], next.log());
  assert.deepEqual(inside(), whole);
  next.say("start");
  assert.equal((await next.next("stopped")).reason, "no-copy");
  next.say("no-copy");
  assert.equal((await next.next("stopped")).reason, "failed");
  // This version may have changed the database by now, so a copy would not be from before the update.
  rmSync(odd, { force: true });
  next.say("start");
  const again = await next.next("stopped");
  assert.deepEqual([again.reason, again.before], ["failed", undefined], next.log());
  assert.deepEqual(inside(), whole);
  repair();
  next.say("start");
  await next.next("running");
  await intact(next);
  await next.quit();
  assert.deepEqual(inside(), whole);
});

it("makes no copy of a database that is a link to another place, and opens it when the person says so", async () => {
  const away = join(temporary, "away");
  for (const linked of ["database-18/pg_wal", "database-18"]) {
    const path = join(library, linked);
    renameSync(path, away);
    symlinkSync(away, path);
    const next = open(data, { from: version("9.2." + linked.length) }), stopped = await next.next("stopped");
    assert.deepEqual([stopped.reason, stopped.restarts, stopped.before], ["linked", 0, undefined], next.log());
    assert.deepEqual(inside(), whole);
    next.say("no-copy");
    await next.next("running");
    await intact(next);
    await next.quit();
    rmSync(path);
    renameSync(away, path);
  }
  const last = await start();
  await intact(last);
  await last.quit();
});

it("does not copy while another app has the library open, and stops a copy with the app", async () => {
  const app = await start(), rival = open(data, { from: version("9.3.0"), rival: 1000 });
  assert.equal((await rival.next("stopped")).reason, "in-use");
  assert.deepEqual(inside(), whole);
  rival.say("quit");
  await until(() => !alive(rival.pid), () => "the end of the second app");
  await app.quit();
  for (const ms of [0, 5, 20, 60]) {
    const next = open(data, { from: join(temporary, "9.3.0") });
    await next.next("starting", ({ step }) => step === "copy");
    await pause(ms);
    await next.quit();
    assert.equal(next.state()?.is, "off");
    assert.ok(inside().every(name => !name.includes(".copy-")), `${ms} ms: ${inside()}`);
  }
  const last = await start();
  await intact(last);
  await last.quit();
});

/** A small disk of its own. Only a Mac lets everybody make one. */
async function onDisk(name: string, work: (disk: string) => Promise<void>, system = "APFS", size = "200m") {
  const image = join(temporary, name + ".dmg"), disk = join(temporary, name);
  mkdirSync(disk);
  execFileSync("hdiutil", ["create", "-quiet", "-size", size, "-fs", system, "-volname", "reslope-test", image]);
  execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", "-mountpoint", disk, image]);
  // On GitHub's Macs the tables of a new library alone have taken 17 s on such a disk.
  const usual = patience;
  patience = 60_000;
  const failed = await work(disk).then(() => null, error => ({ error }));
  try {
    if (failed) endAll();
    await until(() => ![...seen].some(alive), () => `the end of ${[...seen].filter(alive)}`);
    const said = new Set<string>();
    // The system itself may still look at the new files, and then the disk is busy. hdiutil can also end with an error although the disk is gone.
    await until(() => {
      const { status, stderr } = spawnSync("hdiutil", ["detach", "-force", disk], { encoding: "utf8" });
      said.add(stderr.trim());
      return status === 0 || statSync(disk).dev === statSync(temporary).dev;
    }, () => `${disk} is still busy. ${[...said].join("\n")}\n${holders(disk)}`);
  } catch (error) {
    // What the test itself has found comes first.
    if (!failed) throw error;
    console.error(error);
  } finally { patience = usual; }
  if (failed) throw failed.error;
}
/** Who has files open on a disk. Those of the system are only in the list for an administrator, as on GitHub's computers. */
function holders(disk: string) {
  const [command, ...values] = [...process.env.GITHUB_ACTIONS ? ["sudo", "-n"] : [], "lsof", disk], { stdout, stderr } = spawnSync(command, values, { encoding: "utf8" });
  return stdout + stderr || "lsof names nobody";
}
/** Longer than everything in such a test may take together, with the end of its disk. Otherwise that would go on in the next test. */
const onMac = { skip: process.platform !== "darwin", timeout: 900_000 };

it("opens a library after a first start that had too little space, however little", onMac, () => onDisk("small", async disk => {
  // Too little for the database, for the app's part of it, and then for its tables. The sizes in the middle are close together, because the disk itself takes some too.
  for (const free of [40, 63, 66, 69]) {
    const fill = join(disk, "fill"), folder = join(disk, "Data"), { bavail, bsize } = statfsSync(disk);
    execFileSync("mkfile", [`${Math.floor(bavail * bsize / 1e6) - free}m`, fill]);
    const app = open(folder, { pauses: "1" }), first = await until(() => app.states.find(({ is }) => is === "running" || is === "stopped"), app.log);
    if (first.is === "stopped") assert.equal(first.reason, "disk-full", `${free} MB. ${app.log()}`);
    rmSync(fill);
    if (first.is === "stopped") app.say("start");
    await app.next("running");
    assert.equal((await app.ask("/feed")).status, 200);
    await app.quit();
    // Nobody has opened it yet, so there is nothing to copy.
    assert.doesNotMatch(app.log(), /copy of the database|Copied the database/);
    rmSync(folder, { recursive: true });
  }
}));

it("takes no space for a copy on a disk of a Mac", onMac, () => onDisk("shares", async disk => {
  const free = () => { const { bavail, bsize } = statfsSync(disk); return bavail * bsize / 1e6; };
  await (await start(disk)).quit();
  const before = free(), app = open(disk, { from: broken("9.3.5").from, pauses: "1" });
  await app.next("stopped");
  const copy = join(disk, "My Library/database-18.before-update"), size = parseInt(execFileSync("du", ["-sk", copy], { encoding: "utf8" })) / 1000;
  // What the new version writes takes some. A full copy takes all of its size.
  assert.ok(size > 40 && before - free() < size / 2, `${size} MB, and ${before - free()} MB less are free`);
  await app.quit();
  // Large enough for a full copy too, so that the test measures and does not just run out of space.
}, "APFS", "500m"));

it("says that there is too little space for a copy, before it begins one", onMac, () => onDisk("old", async disk => {
  await (await start(disk)).quit();
  const { bavail, bsize } = statfsSync(disk), fill = join(disk, "fill");
  execFileSync("mkfile", [`${Math.floor(bavail * bsize / 1e6) - 60}m`, fill]);
  // This kind of disk cannot share the bytes of two files.
  const next = open(disk, { from: version("9.4.0") }), stopped = await next.next("stopped");
  assert.deepEqual([stopped.reason, stopped.restarts], ["no-room", 0], next.log());
  await next.logged(/There is no copy of the database: It takes \d+ bytes, and only \d+ are free/);
  rmSync(fill);
  next.say("no-copy");
  await next.next("running");
  assert.equal((await next.ask("/feed")).status, 200);
  await next.quit();
}, "HFS+"));

it("stops after three restarts when the disk is full, and starts again when there is space", onMac, () => onDisk("disk", async disk => {
  const first = await start(disk);
  await first.quit();
  const fill = join(disk, "fill");
  spawnSync("dd", ["if=/dev/zero", "of=" + fill, "bs=64k"], { stdio: "ignore" });
  spawnSync("dd", ["if=/dev/zero", "of=" + fill + "2", "bs=512"], { stdio: "ignore" });
  const app = open(disk), stopped = await app.next("stopped");
  assert.deepEqual([stopped.reason, stopped.restarts], ["disk-full", 3], `${JSON.stringify(app.states)}\n${app.log()}`);
  rmSync(fill);
  app.say("start");
  assert.equal((await app.next("running")).address, first.address);
  await app.quit();
}));
