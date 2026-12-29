import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { accountsNow, loadAccounts, signOut } from "../src/accounts.ts";
import { connections, requests } from "../src/connections.ts";
import type { Library } from "../src/data.ts";
import { largestFile, loadFile } from "../src/one-file.ts";

const server = "https://team.example.test/reslope", what = { slug: "trip", version: "v 3", path: "data/all days.csv" }, never = new AbortController().signal, real = phone.fetch;
let library: Library, asked: { address: string; init: RequestInit }[], answer: (init: RequestInit) => Response | Promise<Response>, sizes: number[];
const headers = (more: Record<string, string> = {}) => ({ "content-type": "application/octet-stream", "content-disposition": "attachment; filename*=UTF-8''all%20days.csv", "x-artifact-version": what.version, ...more });
const saved = () => [...phone.files].filter(([name]) => name.startsWith("cache/saves/")).map(([name, text]) => [name.split("/").at(-1), text]);
const load = (signal = never, more = {}) => loadFile(library, { ...what, ...more }, signal, size => { sizes.push(size); });
/** The body in these parts, which ends or goes on for ever. */
const parts = (all: string[], ends = true) => new ReadableStream<Uint8Array>({ start(to) { for (const part of all) to.enqueue(new TextEncoder().encode(part)); if (ends) to.close(); } });

beforeEach(async () => {
  [asked, sizes, answer] = [[], [], () => new Response(parts(["Oslo,", "3 é"]), { headers: headers() })];
  phone.fetch = async (address, init) => {
    const { pathname } = new URL(address), json = (value: object, more = {}) => Response.json(value, { headers: { "reslope-account": "alex", ...more } });
    if (pathname.endsWith("/auth/app-session")) return json({ account: { id: "alex" }, expiresAt: Date.now() + 1e6 }, { "set-cookie": "__Host-reslope_session=alex; Path=/" });
    if (pathname.endsWith("/auth/me")) return json({ user: new Headers(init.headers).has("cookie") ? { id: "alex" } : null });
    if (!pathname.endsWith("/download")) return json({});
    asked.push({ address, init });
    const reply = await answer(init);
    reply.headers.set("reslope-account", "alex");
    return reply;
  };
  const { id } = await connections.add({ baseUrl: server, allowInsecureHttp: false, label: "Team", account: { subject: "alex", email: "alex@example.test" } }, { accessToken: "token of alex", refreshToken: "r" });
  await loadAccounts();
  library = accountsNow()!.libraries.find(each => each.id === id)!;
});
afterEach(async () => {
  mock.timers.reset();
  phone.full = false;
  for (const { id } of await connections.list()) { await requests.signOut(id); await connections.remove(id); }
  phone.fetch = real;
  phone.files.clear();
  await loadAccounts();
});

it("asks the account's own server for just that file of that version, follows it nowhere else, and keeps no word of the account in the address", async () => {
  const got = await load();
  assert.ok(got.ok);
  assert.deepEqual([saved(), sizes], [[["all days.csv", "Oslo,3 é"]], [5, 9]]);
  const [{ address, init }] = asked as [typeof asked[number]];
  assert.equal(address, `${server}/api/v1/artifacts/trip/download?version=v%203&file=data%2Fall%20days.csv`);
  assert.deepEqual([asked.length, init.redirect, init.credentials], [1, "error", "omit"]);
  assert.match(new Headers(init.headers).get("cookie")!, /=alex$/);
  got.file.drop();
  assert.deepEqual(saved(), []);
});

it("saves an empty file too", async () => {
  answer = () => new Response(null, { headers: headers({ "content-length": "0" }) });
  assert.ok((await load()).ok);
  assert.deepEqual(saved(), [["all days.csv", ""]]);
});

it("does not take the whole archive of an older server for the file, also under the same name", async () => {
  for (const [more, path] of [[{ "content-type": "application/zip", "content-disposition": "attachment; filename*=UTF-8''trip-v3.zip" }], [{ "content-type": "application/zip", "content-disposition": "attachment; filename*=UTF-8''all.zip" }, "all.zip"],
    [{ "content-disposition": "attachment; filename*=UTF-8''other.csv" }], [{ "content-disposition": "attachment" }], [{ "content-type": "text/html" }]] as [Record<string, string>, string?][]) {
    answer = () => new Response("PK", { headers: headers(more) });
    assert.deepEqual([await load(never, path && { path }), saved()], [{ ok: false, reason: "problem" }, []]);
  }
});

it("does not take the file of another version for the one on the screen", async () => {
  for (const other of ["v4", ""]) {
    answer = () => new Response("Oslo,4", { headers: headers({ "x-artifact-version": other }) });
    assert.deepEqual([await load(), saved()], [{ ok: false, reason: "problem" }, []]);
  }
});

it("ends also when the person leaves between two parts", async () => {
  const stop = new AbortController();
  answer = () => new Response(parts(["abc"], false), { headers: headers() });
  assert.deepEqual([await loadFile(library, what, stop.signal, () => stop.abort()), saved()], [{ ok: false, reason: "stopped" }, []]);
});

it("asks for nothing that is no file of a folder", async () => {
  for (const path of ["../a", ".env", "", "/a"]) assert.deepEqual(await load(never, { path }), { ok: false, reason: "missing" });
  assert.deepEqual(asked, []);
});

it("says why it did not come, and keeps no part of it", async () => {
  const large = "x".repeat(1024 * 1024);
  for (const [reason, reply] of [
    ["missing", () => Response.json({ error: "file not found" }, { status: 404 })], ["missing", () => new Response(null, { status: 410 })], ["problem", () => Response.json({}, { status: 500 })],
    ["unreachable", () => { throw new TypeError("Network request failed"); }], ["unreachable", () => new Response(new ReadableStream({ pull(to) { if (sizes.length) to.error(new TypeError("cut")); else to.enqueue(new Uint8Array(3)); } }), { headers: headers() })],
    ["unreachable", () => new Response(parts(["abc"]), { headers: headers({ "content-length": "9" }) })],
    ["large", () => new Response(parts(["abc"], false), { headers: headers({ "content-length": `${largestFile + 1}` }) })], ["large", () => new Response(parts(Array.from({ length: 51 }, () => large), false), { headers: headers() })],
  ] as [string, () => Response][]) {
    sizes.length = 0;
    answer = reply;
    assert.deepEqual([await load(), saved()], [{ ok: false, reason }, []]);
  }
  answer = () => new Response("abc", { headers: headers() });
  phone.full = true;
  assert.deepEqual([await load(), saved()], [{ ok: false, reason: "problem" }, []]);
});

it("goes by the size that the server names, before it loads a byte", async () => {
  let taken = 0;
  const endless = () => new ReadableStream<Uint8Array>({ pull(to) { taken++; to.enqueue(new Uint8Array(3)); } }, { highWaterMark: 0 });
  // Bun sends no `content-length` with a stream. A proxy that packs the answer changes that one, and not ours.
  for (const more of [{}, { "content-length": "3", "content-encoding": "gzip" }] as Record<string, string>[]) {
    answer = () => new Response(endless(), { headers: headers({ "x-artifact-size": `${largestFile + 1}`, ...more }) });
    assert.deepEqual([await load(), sizes, taken, saved()], [{ ok: false, reason: "large" }, [], 0, []]);
    answer = () => new Response(parts(["abc"]), { headers: headers({ "x-artifact-size": "9", ...more }) });
    assert.deepEqual([await load(), saved()], [{ ok: false, reason: "unreachable" }, []]);
    sizes.length = 0;
    answer = () => new Response(parts(["abc"]), { headers: headers({ ...more, "x-artifact-size": "3" }) });
    const got = await load();
    assert.ok(got.ok);
    got.file.drop();
    sizes.length = 0;
  }
  answer = () => new Response(parts(["abc"]), { headers: headers({ "x-artifact-size": `${largestFile}` }) });
  assert.deepEqual(await load(), { ok: false, reason: "unreachable" }, "a file of just the limit is loaded");
});

it("ends at once when the person leaves, before and in the middle of it", async () => {
  const gone = AbortSignal.abort();
  assert.deepEqual([await load(gone), asked], [{ ok: false, reason: "stopped" }, []]);
  for (const reply of [() => new Promise<Response>(() => {}), () => new Response(parts(["abc"], false), { headers: headers() })]) {
    const stop = new AbortController(), loading = load(stop.signal);
    answer = reply;
    await new Promise(done => setTimeout(done, 20));
    stop.abort();
    assert.deepEqual([await loading, asked.at(-1)!.init.signal!.aborted, saved()], [{ ok: false, reason: "stopped" }, true, []]);
  }
});

it("ends with the account when that is signed out", async () => {
  answer = init => new Response(new ReadableStream({ start(to) { to.enqueue(new Uint8Array(3)); init.signal!.addEventListener("abort", () => to.error(new Error("Ended"))); } }), { headers: headers() });
  const loading = load();
  await new Promise(done => setTimeout(done, 20));
  await signOut(library.id);
  assert.deepEqual([(await loading).ok, saved()], [false, []]);
});

it("does not wait for ever for the next part", async () => {
  answer = () => new Response(parts(["abc"], false), { headers: headers() });
  await requests.fetchFor(library.id)(`${server}/api/v1/auth/me`);
  mock.timers.enable({ apis: ["setTimeout"] });
  const loading = load();
  while (!sizes.length) await new Promise(done => setImmediate(done));
  await new Promise(done => setImmediate(done));
  mock.timers.tick(30_000);
  assert.deepEqual([await loading, saved()], [{ ok: false, reason: "unreachable" }, []]);
});
