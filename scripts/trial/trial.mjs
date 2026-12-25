// Trial: proves the parts. bun scripts/trial/trial.mjs <parts> <library> <electron>
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";

const [, , parts, library, electron] = process.argv, url = "http://trial.localhost:47791";
const processes = () => spawnSync("ps", ["-axww", "-o", "pid=,ppid=,rss=,command="], { encoding: "utf8", maxBuffer: 1 << 25 }).stdout.split("\n")
  .map(line => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, parent, rss, command]) => ({ pid: +pid, parent: +parent, rss: +rss, command }));
/** The programs of this library: those from the folder, and what they have started. PostgreSQL renames its children. */
const ours = () => {
  const all = processes(), found = new Set(all.filter(({ command }) => command.startsWith(parts)).map(({ pid }) => pid));
  for (let size = -1; size !== found.size;) { size = found.size; for (const { pid, parent } of all) if (found.has(parent)) found.add(pid); }
  if (postmaster) for (const { pid, parent, command } of all) if (command.startsWith("postgres: ") && known.has(pid)) found.add(pid);
  return all.filter(({ pid }) => found.has(pid));
};
let postmaster = 0; const known = new Set();
const gone = async (what, limit = 25_000) => {
  const start = performance.now();
  while (ours().length && performance.now() - start < limit) await pause(50);
  assert.deepEqual(ours().map(({ pid, command }) => [pid, command.slice(-60)]), [], "stray after " + what);
  return Math.round(performance.now() - start);
};
async function start() {
  const began = performance.now();
  const app = spawn(electron, ["scripts/trial/app.mjs", parts, library], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", TRIAL_URL: url }, stdio: ["ignore", "pipe", "pipe"] });
  const events = [], waiting = []; let log = "";
  app.stderr.on("data", part => { log += part; });
  createInterface({ input: app.stdout }).on("line", line => { let event; try { event = JSON.parse(line); } catch { log += line + "\n"; return; } events.push(event); for (const wake of waiting.splice(0)) wake(); });
  const exited = new Promise(done => app.once("exit", (code, signal) => { done(code ?? signal); for (const wake of waiting.splice(0)) wake(); }));
  const event = async (key, value, limit = 40_000) => {
    const end = Date.now() + limit;
    for (;;) {
      const at = events.findIndex(each => key in each && (value === undefined || each[key] === value));
      if (at >= 0) return events.splice(at, 1)[0];
      if (Date.now() > end || app.exitCode !== null) throw new Error(`no ${key} ${value ?? ""}\n${JSON.stringify(events)}\n${log.slice(-3000)}`);
      await Promise.race([new Promise(done => waiting.push(done)), pause(200)]);
    }
  };
  const ready = await event("proof");
  const enter = async proof => {
    const reply = await fetch(url + "/api/v1/auth/local-session", { method: "POST", headers: { authorization: "Bearer " + proof } });
    assert.equal(reply.status, 200);
    return reply.headers.get("set-cookie").split(";")[0];
  };
  let cookie = await enter(ready.proof);
  const page = path => fetch(url + path, { headers: { cookie } });
  const home = await page("/"); assert.equal(home.status, 200); await home.text();
  const firstPage = Math.round(performance.now() - began);
  postmaster = +readFileSync(join(library, "database/postmaster.pid"), "utf8").split("\n")[0];
  known.clear(); for (const { pid } of ours()) known.add(pid);
  return {
    ...ready, firstPage, page, event, exited, app, log: () => log, again: async proof => { cookie = await enter(proof); },
    publish: async title => {
      const reply = await fetch(url + "/api/v1/artifacts", { method: "POST", headers: { "content-type": "application/json", cookie, origin: url }, body: JSON.stringify({ mode: "paste", title, html: `<h1>${title}</h1>` }) });
      assert.equal(reply.status, 200, await reply.clone().text());
      return (await reply.json()).slug;
    },
    quit: async () => { app.kill("SIGTERM"); const { quit } = await event("quit"); await exited; return quit; },
  };
}
const slugs = [];
async function intact(run, why) {
  const list = await (await run.page("/api/v1/me/artifacts?limit=100")).text();
  for (const { slug, title } of slugs) {
    assert.ok(list.includes(slug), `${why}: ${slug} is in the list`);
    const page = await run.page("/s/" + slug); assert.equal(page.status, 200, why); assert.ok((await page.text()).includes(title), why);
  }
}
const add = async (run, title) => { slugs.push({ slug: await run.publish(title), title }); };
const kill = (...pids) => { for (const pid of pids) process.kill(pid, "SIGKILL"); };
const out = (name, value) => console.log(name.padEnd(34), typeof value === "string" ? value : JSON.stringify(value));

if (process.env.TRIAL_FULL) {
  // A small volume runs full while the library is open.
  const { writeSync, openSync, closeSync, rmSync, statfsSync } = await import("node:fs"), filler = process.env.TRIAL_FULL, free = () => { const at = statfsSync(library); return Math.round(at.bavail * at.bsize / 1e6) + " MB"; };
  const run = await start(); await add(run, "Before the disk is full"); out("free", free());
  const file = openSync(filler, "w"); for (const size of [1 << 20, 4096]) try { for (;;) writeSync(file, Buffer.alloc(size, 1)); } catch (error) { if (error.code !== "ENOSPC") throw error; }
  closeSync(file); out("free now", free());
  const answers = {};
  for (let time = 0; time < 40; time++) { const status = await run.publish("Too much " + "x".repeat(200) + time).then(() => 200, error => /(\d{3}) !== 200|actual: (\d+)/.exec(String(error))?.[1] ?? String(error.message).slice(0, 60)); answers[status] = (answers[status] ?? 0) + 1; await pause(50); }
  out("publishing on a full disk", answers); out("reading still works", String((await run.page("/s/" + slugs[0].slug).catch(() => ({ status: "no answer" }))).status));
  await pause(500); out("events", (await run.event("database", undefined, 300).catch(() => "the database went on")));
  rmSync(filler); await pause(1500); out("free again", free());
  const after = await run.publish("After it").then(slug => { slugs.push({ slug, title: "After it" }); return "works without a restart"; }, error => String(error.message).slice(0, 200)); out("publishing with space", after);
  await intact(run, "full disk"); out("quit", await run.quit()); await gone("quit");
  const next = await start(); await intact(next, "full disk, next start"); out("library intact after", slugs.length + " artifacts"); await next.quit(); await gone("quit"); console.log(run.log().split("\n").filter(line => /FATAL|PANIC|No space/.test(line)).slice(0, 6).join("\n").slice(0, 900)); process.exit(0);
}
let run = await start();
out("first start", { firstPage: run.firstPage, ...run.took });
await add(run, "Tide table"); await intact(run, "first");
assert.equal(execFileSync("sh", ["-c", `lsof -nP -a -p ${postmaster} -i || true`], { encoding: "utf8" }), "", "the database has no port");
const seen = processes().filter(({ pid }) => known.has(pid)).map(({ command }) => command).join("\n");
assert.ok(!seen.includes(run.proof));
out("quit", await run.quit()); out("nothing left after ms", await gone("quit"));

for (let time = 0; time < 3; time++) { run = await start(); out("later start", { firstPage: run.firstPage, ...run.took }); await intact(run, "later"); if (time < 2) { await run.quit(); await gone("quit"); } }
await pause(5000);
out("memory at rest, MB", Object.fromEntries(ours().map(({ rss, command }) => [command.startsWith(parts) ? command.slice(parts.length + 1, parts.length + 26) : command.slice(0, 40), Math.round(rss / 1024)])));
const footprint = pid => { const text = spawnSync("footprint", [String(pid)], { encoding: "utf8" }).stdout; return /Footprint: ([\d.]+ \w+)/.exec(text)?.[1] ?? "?"; };
if (process.platform === "darwin") out("footprint", { server: footprint(run.pids.server), postmaster: footprint(postmaster), keeper: footprint(run.pids.keeper), children: ours().filter(({ parent }) => parent === postmaster).map(({ pid }) => footprint(pid)).join(", ") });

// A second app on the same library gives up, and the first one goes on.
{ const began = performance.now(), rival = spawn(electron, ["scripts/trial/app.mjs", parts, library], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "ignore", "pipe"] });
  let said = ""; rival.stderr.on("data", part => { said += part; }); const code = await new Promise(done => rival.once("exit", done));
  assert.notEqual(code, 0); assert.match(said, /another app has this library open/); process.kill(postmaster, 0); await intact(run, "rival"); out("second app gives up after ms", Math.round(performance.now() - began)); }
// Like sleep: nothing runs for a while.
{ const all = ours().map(({ pid }) => pid); for (const pid of all) process.kill(pid, "SIGSTOP"); await pause(4000); for (const pid of all) process.kill(pid, "SIGCONT"); await intact(run, "sleep"); out("stopped for 4 s and woken", "works"); }

// kill -9 of each, one after the other.
await add(run, "Before the server dies"); kill(run.pids.server);
let began = performance.now(), next = await run.event("server", "ready again"); await run.again(next.proof); out("server killed: back after ms", Math.round(performance.now() - began)); await intact(run, "server");
run.pids.server = next.pid;
await add(run, "Before a backend dies"); { const backend = ours().find(({ parent, command }) => parent === postmaster && command.includes("reslope reslope")); kill(backend.pid); }
await pause(300); began = performance.now(); for (;;) { const reply = await run.page("/api/v1/me/artifacts"); if (reply.status === 200) break; assert.ok(performance.now() - began < 15_000, "backend"); await pause(50); }
out("backend killed: answers after ms", 300 + Math.round(performance.now() - began)); await intact(run, "backend");
for (const [name, victim] of [["postmaster", () => postmaster], ["keeper", () => run.keeper ?? run.pids.keeper]]) {
  await add(run, `Before the ${name} dies`); began = performance.now(); kill(victim());
  await run.event("database", "ready again"); const ready = Math.round(performance.now() - began);
  for (;;) { const reply = await run.page("/api/v1/me/artifacts"); if (reply.status === 200) break; assert.ok(performance.now() - began < 20_000, name); await pause(50); }
  out(`${name} killed: ready, answers after ms`, [ready, Math.round(performance.now() - began)]); await intact(run, name);
  postmaster = +readFileSync(join(library, "database/postmaster.pid"), "utf8").split("\n")[0]; known.clear(); for (const { pid } of ours()) known.add(pid);
  assert.equal(ours().filter(({ command }) => command.includes("postgres/bin/postgres -D") && !command.includes("server/keeper")).length, 1, "one postmaster");
  run.keeper = ours().find(({ command }) => command.startsWith(join(parts, "server/keeper"))).pid;
}
await add(run, "Before the app dies"); kill(run.pids.app); out("app killed: nothing left after ms", await gone("app"));
run = await start(); await intact(run, "app"); out("start after it", { firstPage: run.firstPage, ...run.took });
// Everything that could clean up dies at once. Only the database itself is left.
await add(run, "Before all of them die"); kill(run.pids.app, run.pids.server, run.pids.keeper); await pause(500);
out("app, server and keeper killed: left", ours().length + " processes of the database");
run = await start(); await intact(run, "orphan"); out("start over the left database", { firstPage: run.firstPage, ...run.took });
assert.equal(ours().filter(({ command }) => command.startsWith(join(parts, "postgres/bin/postgres"))).length, 1, "one postmaster");
// Like a power cut: all at once, with a writer at work.
await add(run, "Before the power goes"); void Promise.allSettled(Array.from({ length: 6 }, (_, at) => run.publish("Half " + at))); await pause(30);
kill(run.pids.app, ...ours().map(({ pid }) => pid)); await pause(500); assert.equal(ours().length, 0);
assert.ok(existsSync(join(library, "database/postmaster.pid")));
// The number in the left file belongs to another program of the same person by now.
const other = spawn("sleep", ["60"]); { const file = join(library, "database/postmaster.pid"), lines = readFileSync(file, "utf8").split("\n"); lines[0] = String(other.pid); writeFileSync(file, lines.join("\n")); }
run = await start(); await intact(run, "power"); out("start after all died, reused pid", { firstPage: run.firstPage, ...run.took }); assert.equal(other.exitCode, null, "the other program still runs"); other.kill();
out("last quit", await run.quit()); await gone("the end");
out("library intact", slugs.length + " artifacts after every step");
