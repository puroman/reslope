/** Runs the keeper with the PostgreSQL that `bun run --cwd apps/desktop postgres` has built, and ends each program in every way. */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, it } from "node:test";
import { SQL } from "bun";

const keeper = join(import.meta.dirname, "out/keeper"), builds = join(import.meta.dirname, "../postgres/out");
const temporary = mkdtempSync(join(tmpdir(), "reslope-keeper-")), sockets = join(temporary, "s"), { username } = userInfo();
/** Every program of a test has this in its command line, because PostgreSQL shows the name of the cluster for all of its processes. */
const mark = "keeper-test-" + process.pid;
const env = { PATH: "/usr/bin:/bin" };
let postgres: string, data: string;

const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(ready: () => unknown, what: string, ms = 20_000) {
  for (const end = Date.now() + ms; !ready(); await pause(20)) assert.ok(Date.now() < end, "Not in time: " + what);
}
const running = () => spawnSync("ps", ["-axww", "-o", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 1 << 26 }).stdout.split("\n").filter(line => line.includes(mark))
  .map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)!).map(([, pid, parent, command]) => ({ pid: Number(pid), parent: Number(parent), command }));
const nothingLeft = (ms?: number) => until(() => !running().length, "the end of " + JSON.stringify(running().map(({ command }) => command.slice(0, 60))), ms);
const kill = (signal: NodeJS.Signals, ...pids: number[]) => { for (const pid of pids) process.kill(pid, signal); };
const pidFile = () => join(data, "postmaster.pid");
const written = () => Number(readFileSync(pidFile(), "utf8").split("\n")[0]);
const settings = () => ["-k", sockets, "-c", "listen_addresses=", "-c", "cluster_name=" + mark];

/** Starts the app. `heard` is what it says, line by line. */
function open(folder = data, ...more: string[]) {
  const app = spawn(process.execPath, [join(import.meta.dirname, "app.mjs"), keeper, folder, postgres, ...settings(), ...more], { stdio: ["ignore", "pipe", "pipe"] });
  const heard: string[] = [];
  let errors = "";
  app.stdout.on("data", text => heard.push(...String(text).trim().split("\n")));
  app.stderr.on("data", text => { errors += text; });
  const hears = (what: string, ms?: number) => until(() => heard.some(line => line.startsWith(what)), `${what}. Heard: ${heard} ${errors}`, ms);
  return {
    app, heard, hears, errors: () => errors, pid: app.pid!,
    keeper: () => Number(heard.find(line => line.startsWith("keeper "))!.slice(7)),
    ended: async (ms?: number) => { await hears("ended", ms); return heard.find(line => line.startsWith("ended "))!.slice(6); },
  };
}
async function start() {
  const run = open();
  await run.hears("ready");
  return { ...run, database: written() };
}
async function quit(run: ReturnType<typeof open>) {
  kill("SIGTERM", run.pid);
  assert.equal(await run.ended(), "0", run.errors());
  await nothingLeft(2000);
}
/** Asks the database, over a new connection. */
async function ask(query: string) {
  const sql = new SQL(`postgres://${encodeURIComponent(username)}@localhost/postgres?host=${encodeURIComponent(sockets)}`, { max: 1 });
  try { return [...await sql.unsafe(query)].map(row => Object.values(row as object)[0]); } finally { await sql.close(); }
}
let kept = 0;
/** One more line, and all lines before it are still there. */
async function intact() {
  await ask(`insert into kept values (${++kept})`);
  assert.deepEqual(await ask("select n from kept order by n"), Array.from({ length: kept }, (_, at) => at + 1));
}
const create = (folder: string) => execFileSync(join(postgres, "../initdb"), ["-D", folder, "-U", username, "--auth=peer", "--encoding=UTF8", "--locale-provider=builtin", "--locale=C.UTF-8"], { env });
/** Another program of the same person, whose number the left postmaster.pid has by now. */
function takeNumber() {
  const other = spawn("sleep", ["600"]), lines = readFileSync(pidFile(), "utf8").split("\n");
  writeFileSync(pidFile(), [other.pid, ...lines.slice(1)].join("\n"));
  return other;
}

before(async () => {
  const [archive] = readdirSync(builds).filter(name => name.endsWith(`-${process.platform}-${process.arch}.tar.xz`));
  execFileSync("tar", ["xf", join(builds, archive), "-C", temporary]);
  postgres = join(temporary, archive.replace(".tar.xz", ""), "bin/postgres");
  data = join(temporary, "My Library", "database-18");
  mkdirSync(sockets, { mode: 0o700 });
  create(data);
  const run = await start();
  await ask("create table kept (n int)");
  await quit(run);
});
const others: ChildProcess[] = [];
afterEach(async () => {
  for (const other of others.splice(0)) other.kill();
  // After a test that failed, so that the next one starts with nothing. Only what this file has started has the mark.
  for (const { pid } of running()) try { process.kill(pid, "SIGKILL"); } catch { /* It has just ended. */ }
});
after(() => rmSync(temporary, { recursive: true, force: true }));

it("starts, keeps nothing else that the app has open, and quits", async () => {
  const run = await start();
  await intact();
  await run.hears("dropped");
  assert.deepEqual(running().filter(({ parent }) => parent === run.keeper()).map(({ pid }) => pid), [run.database]);
  await quit(run);
  assert.throws(written, /ENOENT/);
});

it("quits when the app ends before the database is ready", async () => {
  for (const ms of [0, 10, 30, 60]) {
    const run = open();
    await run.hears("keeper");
    await pause(ms);
    kill("SIGKILL", run.pid);
    await nothingLeft();
  }
  const run = await start();
  await intact();
  await quit(run);
});

it("ends the database when the app is killed", async () => {
  const run = await start();
  await intact();
  kill("SIGKILL", run.pid);
  await nothingLeft(5000);
  const next = await start();
  await intact();
  await quit(next);
});

it("says when the database is killed, and the next one goes on", async () => {
  const run = await start();
  await intact();
  kill("SIGKILL", run.database);
  assert.equal(await run.ended(2000), "137");
  const next = await start();
  await intact();
  await quit(next);
});

it("stays when one connection is killed", async () => {
  const run = await start();
  await intact();
  const sql = new SQL(`postgres://${encodeURIComponent(username)}@localhost/postgres?host=${encodeURIComponent(sockets)}`, { max: 1 });
  const [{ pid }] = await sql`select pg_backend_pid() as pid`;
  kill("SIGKILL", pid);
  await sql.close().catch(() => {});
  await until(() => run.errors().includes("reinitializing"), "the repair");
  for (const end = Date.now() + 10_000; !await ask("select 1").catch(() => null); await pause(50)) assert.ok(Date.now() < end, run.errors());
  await intact();
  assert.equal(written(), run.database);
  assert.ok(!run.heard.some(line => line.startsWith("ended")));
  await quit(run);
});

for (const both of [false, true]) {
  it(`stops the database that a killed keeper has left, ${both ? "also when the app was killed with it" : "and starts its own"}`, async () => {
    const run = await start();
    await intact();
    kill("SIGKILL", run.keeper(), ...both ? [run.pid] : []);
    if (!both) assert.equal(await run.ended(), "SIGKILL");
    await pause(300);
    process.kill(run.database, 0);
    const next = await start();
    assert.notEqual(next.database, run.database);
    assert.throws(() => process.kill(run.database, 0), "The earlier database still runs");
    await intact();
    await quit(next);
  });
}

it("leaves another program alone whose number is in a left postmaster.pid", async () => {
  const run = await start();
  await intact();
  kill("SIGKILL", run.pid, ...running().map(({ pid }) => pid).filter(pid => pid !== run.pid));
  await nothingLeft();
  const other = takeNumber();
  others.push(other);
  const next = await start();
  await intact();
  await quit(next);
  // The same while a last process of the old database still holds the lock.
  const last = spawn("perl", ["-MFcntl=:DEFAULT,:flock", "-e", `sysopen(D, $ARGV[0], O_RDONLY) && flock(D, LOCK_EX) or die $!; $| = 1; print "held"; sleep 2`, data], { stdio: ["ignore", "pipe", "inherit"] });
  others.push(last);
  await once(last.stdout, "data");
  writeFileSync(pidFile(), `${other.pid}\n${data}\n`);
  const third = await start();
  assert.equal(last.exitCode, 0, "It did not wait for the lock");
  await intact();
  await quit(third);
  assert.deepEqual([other.exitCode, other.signalCode], [null, null]);
});

it("gives up when another app has the library open, and does not touch it", async () => {
  const run = await start(), rival = open();
  assert.equal(await rival.ended(), "75");
  assert.match(rival.errors(), /another app has this library open/);
  assert.equal(written(), run.database);
  await intact();
  await quit(run);
});

it("waits for the keeper of an app that is just ending", async () => {
  const run = await start();
  kill("SIGSTOP", run.database);
  kill("SIGTERM", run.pid);
  const next = open();
  await pause(1500);
  assert.ok(!next.heard.includes("ready"));
  kill("SIGCONT", run.database);
  assert.equal(await run.ended(), "0");
  await next.hears("ready");
  await intact();
  await quit(next);
});

it("does not touch a database that was started without a keeper", async () => {
  const alone = spawn(postgres, ["-D", data, ...settings()], { env, stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  alone.stderr.on("data", text => { said += text; });
  await until(() => said.includes("ready to accept"), "the database");
  const run = open();
  assert.equal(await run.ended(), "75");
  assert.match(run.errors(), /no app has started/);
  await intact();
  alone.kill("SIGINT");
  await once(alone, "exit");
  await nothingLeft();
});

it("goes on after everything has stood still, like in sleep", async () => {
  const run = await start(), all = running().map(({ pid }) => pid);
  kill("SIGSTOP", ...all);
  await pause(4000);
  kill("SIGCONT", ...all);
  await intact();
  assert.equal(written(), run.database);
  await quit(run);
});

it("ends a database that cannot end by itself, and the next one repairs it", async () => {
  const run = await start();
  await intact();
  // Without this process the database cannot write everything. After ten seconds the keeper asks more firmly.
  kill("SIGSTOP", running().find(({ command }) => command.includes("checkpointer"))!.pid);
  kill("SIGTERM", run.pid);
  await run.ended(30_000);
  assert.match(run.errors(), /received immediate shutdown request/);
  await nothingLeft();
  const next = await start();
  await until(() => next.errors().includes("automatic recovery"), "the repair");
  await intact();
  await quit(next);
});

it("works with a path as long as PostgreSQL takes, and refuses what is no library", async () => {
  // Of a path PostgreSQL takes 1023 bytes, and it adds its own names to that of the directory.
  let long = join(temporary, "long");
  while (long.length < 800) long = join(long, "x".repeat(Math.min(150, 800 - long.length)));
  create(long);
  const run = open(long);
  await run.hears("ready");
  assert.deepEqual(await ask("select 1"), [1]);
  await quit(run);
  for (const [folder, code] of [[join(long, "y/".repeat(3000)), "1"], [temporary, "1"], [join(temporary, "none"), "1"]]) assert.equal(await open(folder).ended(), code);
  await nothingLeft();
  assert.equal(spawnSync(keeper, []).status, 64);
});
