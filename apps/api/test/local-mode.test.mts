import assert from "node:assert/strict";
import { spawn, type StdioOptions } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { disposableDatabase, root, until } from "./fixture.mts";
import { pageFetch } from "./page-fetch.mts";

function launch(env: NodeJS.ProcessEnv, stdio: StdioOptions = ["pipe", "pipe", "pipe", "pipe"]) {
  const child = spawn(process.execPath, ["scripts/local-server.mjs"], { cwd: root, env: { NODE_ENV: "production", ...env }, stdio });
  let log = "";
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", data => { log += data; });
  const exited = once(child, "exit");
  return { child, exited, log: () => log, async stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    return exited;
  } };
}

async function open(env: NodeJS.ProcessEnv) {
  const server = launch(env);
  const lines = createInterface({ input: server.child.stdio[3] as Readable });
  const [line] = await Promise.race([
    once(lines, "line"),
    server.exited.then(() => { throw new Error("The local server stopped:\n" + server.log()); }),
  ]);
  const { url, proof } = JSON.parse(line) as { url: string; proof: string };
  const exchange = () => fetch(url + "/api/v1/auth/local-session", { method: "POST", headers: { authorization: "Bearer " + proof } });
  return { ...server, url, proof, exchange };
}

/** fetch may not send another Host, so this one speaks HTTP itself. */
async function statusFor(url: string, host: string) {
  const outgoing = request(url, { headers: { host } }).end();
  const [incoming] = await once(outgoing, "response");
  incoming.resume();
  return incoming.statusCode;
}

test("local mode serves one owner on one loopback port", async t => {
  const database = await disposableDatabase();
  t.after(database.close);
  const parent = await mkdtemp(join(tmpdir(), "local-mode-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const data = join(parent, "library");
  const env = { RESLOPE_DATABASE_URL: database.url, RESLOPE_DATA_DIR: data };

  const first = await open(env);
  t.after(first.stop);
  assert.match(first.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await stat(data)).mode & 0o777, 0o700);
  for (const path of ["/api/v1/auth/me", "/", "/healthz"]) {
    assert.equal(await statusFor(first.url + path, "evil.example"), 400, path);
    assert.equal(await statusFor(first.url + path, "localhost:" + new URL(first.url).port), 400, path);
  }
  assert.equal((await fetch(first.url)).status, 401);
  const { release } = await (await fetch(first.url + "/api/v1/instance")).json() as { release: string };
  assert.equal(release, JSON.parse(await readFile(new URL("package.json", root), "utf8")).version);

  const reply = await first.exchange();
  assert.equal(reply.status, 200);
  const cookie = reply.headers.get("set-cookie")!.split(";")[0];
  assert.equal((await first.exchange()).status, 401);
  const signedIn = (address: string) => fetch(address, { headers: { cookie } });
  for (const path of ["/for-agents", "/for-agents/reference", "/account"]) {
    const page = await signedIn(first.url + path);
    assert.equal(page.status, 200, path);
    assert.match(page.headers.get("content-type")!, /^text\/html/, path);
  }
  const discovery = await (await signedIn(first.url + "/.well-known/oauth-authorization-server")).json() as { issuer: string };
  assert.equal(discovery.issuer, first.url);

  const post = (headers: Record<string, string>) => pageFetch()(first.url + "/api/v1/artifacts", { method: "POST",
    headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ mode: "paste", title: "Tide table", html: "<h1>Low water</h1>" }) });
  assert.equal((await post({ origin: first.url })).status, 401);
  assert.equal((await post({ cookie, origin: "http://evil.example" })).status, 401);
  const created = await post({ cookie, origin: first.url });
  assert.equal(created.status, 200);
  const { slug } = await created.json() as { slug: string };
  const home = await signedIn(first.url);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Tide table/);
  assert.equal((await signedIn(`${first.url}/s/${slug}`)).status, 200);

  const token = await pageFetch()(first.url + "/api/v1/me/tokens", { method: "POST",
    headers: { "content-type": "application/json", cookie, origin: first.url }, body: JSON.stringify({ name: "Terminal" }) });
  assert.equal(token.status, 201);
  assert.equal((await post({ authorization: "Bearer " + (await token.json() as { token: string }).token })).status, 200);

  const rival = launch({ ...env, RESLOPE_DATA_DIR: join(parent, "other"), RESLOPE_PUBLIC_URL: first.url });
  assert.deepEqual(await rival.exited, [1, null]);
  assert.equal((await signedIn(first.url)).status, 200, "A start that cannot take the port leaves the session alone");

  assert.ok(!first.log().includes(first.proof), "The proof must stay out of the log");
  assert.deepEqual(await first.stop(), [0, null], first.log());

  const second = await open({ ...env, RESLOPE_PUBLIC_URL: first.url });
  t.after(second.stop);
  assert.equal(second.url, first.url);
  assert.notEqual(second.proof, first.proof);
  assert.equal((await signedIn(second.url)).status, 401, "A session ends with the start that opened it");
  const next = (await second.exchange()).headers.get("set-cookie")!.split(";")[0];
  assert.match(await (await fetch(second.url, { headers: { cookie: next } })).text(), /Tide table/);
  await second.stop();

  await database.pool.query(`INSERT INTO users (id, auth_provider, provider_subject, email_verified, guest_since, created_at, updated_at)
    VALUES ('usr_other', 'oidc', 'other', false, 5, 1, 1)`);
  const shared = launch(env);
  assert.deepEqual(await shared.exited, [1, null]);
  assert.match(shared.log(), /holds other accounts/);
  const { rows } = await database.pool.query("SELECT guest_since FROM users WHERE id='usr_other'");
  assert.equal(Number(rows[0].guest_since), 5, "A refused start changes nothing");
  await database.pool.query("DELETE FROM users WHERE id='usr_other'");

  await database.pool.query("UPDATE users SET disabled_at=1 WHERE auth_provider='local'");
  const disabled = launch(env);
  assert.deepEqual(await disabled.exited, [1, null]);
  assert.match(disabled.log(), /owner of this library is disabled/);
});

test("local mode refuses to start without a private pipe or with hosted settings", async () => {
  const env = { RESLOPE_DATABASE_URL: "postgres://127.0.0.1:1/none", RESLOPE_DATA_DIR: join(tmpdir(), "local-mode-unused") };
  const bare = launch(env, ["pipe", "pipe", "pipe"]);
  assert.deepEqual(await bare.exited, [1, null]);
  assert.match(bare.log(), /pipe on file descriptor 3/);

  const hosted = launch({ ...env, RESLOPE_OIDC_ISSUER: "https://login.example.org", RESLOPE_PUBLIC_URL: "https://studio.example.org", RESLOPE_CREATE_POLICY: "open" });
  assert.deepEqual(await hosted.exited, [1, null]);
  for (const name of ["RESLOPE_OIDC_ISSUER", "RESLOPE_PUBLIC_URL", "RESLOPE_CREATE_POLICY"]) assert.match(hosted.log(), new RegExp(name));
});

async function library(t: TestContext) {
  const database = await disposableDatabase();
  t.after(database.close);
  const data = await mkdtemp(join(tmpdir(), "local-mode-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  return { database, env: { RESLOPE_DATABASE_URL: database.url, RESLOPE_DATA_DIR: data } };
}
const running = (pid: number) => { try { return process.kill(pid, 0); } catch { return false; } };

test("one server at a time runs on a library, and a dead one leaves nothing to clean up", async t => {
  const { env } = await library(t);
  const first = await open(env);
  t.after(first.stop);
  const cookie = (await first.exchange()).headers.get("set-cookie")!.split(";")[0];

  const second = launch(env);
  t.after(second.stop);
  assert.deepEqual(await Promise.race([second.exited, delay(15_000, "still running", { ref: false })]), [1, null]);
  assert.match(second.log(), /Another Reslope server is using this library/);
  assert.equal((await fetch(first.url, { headers: { cookie } })).status, 200, "The first session goes on");

  first.child.kill("SIGKILL");
  await first.exited;
  const third = await open(env);
  t.after(third.stop);
  assert.equal((await third.exchange()).status, 200);
  // An app that is opened again at once starts its server while the old one is still stopping.
  third.child.kill("SIGTERM");
  const fourth = await open(env);
  t.after(fourth.stop);
  assert.deepEqual(await third.exited, [0, null], third.log());
  assert.equal((await fourth.exchange()).status, 200);
});

/** Stands in for the app. Only this process holds the other ends of the server's pipes. */
const app = `const server = require("node:child_process").spawn(process.execPath, ["scripts/local-server.mjs"], { stdio: ["pipe", "pipe", "pipe", "pipe"] });
  console.log(server.pid);
  server.stdio[3].once("data", () => console.log("ready"));
  server.stdout.on("data", data => { if (data.includes("waiting for another server")) console.log("waiting"); });
  setInterval(() => {}, 1000);`;

/** Kills the app once `ready` has passed and returns how long its server lived on. */
async function abandon(t: TestContext, env: NodeJS.ProcessEnv, ready: (line: () => Promise<string>) => Promise<unknown>) {
  const parent = spawn(process.execPath, ["-e", app], { cwd: root, env: { NODE_ENV: "production", ...env }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => { parent.kill("SIGKILL"); });
  const lines = createInterface({ input: parent.stdout })[Symbol.asyncIterator]();
  const line = async () => (await lines.next()).value as string;
  const pid = Number(await line());
  t.after(() => { if (running(pid)) process.kill(pid, "SIGKILL"); });
  await ready(line);
  parent.kill("SIGKILL");
  const killed = Date.now();
  await until(() => !running(pid), "the server to stop by itself");
  return Date.now() - killed;
}

test("the server stops when the app that started it dies, ready or not", async t => {
  const { database, env } = await library(t);
  assert.ok(await abandon(t, env, async line => assert.equal(await line(), "ready")) < 3000);

  const upgrading = await database.pool.connect();
  await upgrading.query("SELECT pg_advisory_lock(4127713)");
  try {
    const waiting = "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted";
    assert.ok(await abandon(t, env, () => until(async () => (await database.pool.query(waiting)).rowCount, "the server to wait")) < 3000);
  } finally { upgrading.release(true); }
  await (await open(env)).stop();
});

test("a server that waits for the library stops at once and leaves the running one alone", async t => {
  const { env } = await library(t);
  const first = await open(env);
  t.after(first.stop);
  const cookie = (await first.exchange()).headers.get("set-cookie")!.split(";")[0];

  const orphan = await abandon(t, env, async line => assert.equal(await line(), "waiting"));
  assert.ok(orphan < 1500, `${orphan} ms after the app died`);

  const second = launch(env);
  t.after(second.stop);
  await until(() => second.log().includes("waiting for another server"), "the second server to wait");
  const asked = Date.now();
  second.child.kill("SIGTERM");
  await second.exited;
  const signalled = Date.now() - asked;
  assert.ok(signalled < 1500, `${signalled} ms after SIGTERM`);
  t.diagnostic(`stopped ${orphan} ms after the app died, ${signalled} ms after SIGTERM`);
  assert.equal((await fetch(first.url, { headers: { cookie } })).status, 200, "The first session goes on");
});

test("a stop does not wait for a connection that never sent a request", async t => {
  const { env } = await library(t);
  const server = await open(env);
  t.after(() => { server.child.kill("SIGKILL"); });
  await (await server.exchange()).text();
  // A browser opens such connections ahead of its next request.
  const spare = connect(Number(new URL(server.url).port), "127.0.0.1").on("error", () => {});
  t.after(() => spare.destroy());
  await once(spare, "connect");
  const asked = Date.now();
  server.child.kill("SIGTERM");
  assert.deepEqual(await server.exited, [0, null], server.log());
  assert.ok(Date.now() - asked < 2000, `${Date.now() - asked} ms`);
});

test("a stop ends within a known time even when a worker hangs", async t => {
  const { database, env } = await library(t);
  const server = await open(env);
  t.after(() => { server.child.kill("SIGKILL"); });
  const blocker = await database.pool.connect();
  await blocker.query("BEGIN; LOCK TABLE package_jobs IN ACCESS EXCLUSIVE MODE");
  try {
    await until(async () => (await blocker.query("SELECT 1 FROM pg_locks WHERE NOT granted")).rowCount, "the package worker to hang");
    server.child.kill("SIGTERM");
    const stopped = await Promise.race([server.exited, delay(8000, "still running", { ref: false })]);
    assert.deepEqual(stopped, [1, null], server.log());
    assert.match(server.log(), /grace period expired/);
  } finally { blocker.release(true); }
  await (await open(env)).stop();
});

test("local mode refuses to start without a pipe on standard input", async () => {
  const server = launch({ RESLOPE_DATABASE_URL: "postgres://127.0.0.1:1/none", RESLOPE_DATA_DIR: join(tmpdir(), "local-mode-unused") }, ["ignore", "pipe", "pipe", "pipe"]);
  assert.deepEqual(await server.exited, [1, null]);
  assert.match(server.log(), /pipe on standard input/);
});
