import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { Platform } from "react-native";
import { accountsNow, comeBack, loadAccounts, signInTo, signOut } from "../src/accounts.ts";
import { dropUnnamedSecrets, connections, requests, signIn } from "../src/connections.ts";
import { createHash } from "node:crypto";
import { launchIdentity, lookupPath, ticketPath } from "@reslope/contracts/launch";
import { placement } from "../src/native-shortcut.ts";
import { createShortcut, openShortcut, type Choice, type Placement } from "../src/shortcuts.ts";
import { copiesOf, countCopies, folderOf, isOutdated, makingOf, removeCopy, stopMaking, subscribeCopies, tidyCopies, usedByCopies } from "../src/copies.ts";
import { openCopy } from "../src/copy.ts";
import { enterPasscode, isUnlocked } from "../src/passcodes.ts";
import { cachePins, checkCopies, copiesFor, isGone, keepOffline, pinnedCopies } from "../src/copying.ts";
import { offlineLimits } from "../src/data.ts";
import { setOfflineLimit } from "../src/settings.ts";

const baseUrl = "https://team.example.test", hour = 60 * 60_000, start = Date.now();
const policy = "sandbox allow-downloads allow-forms allow-modals allow-popups allow-scripts";
const report = { slug: "report", title: "Report", kind: "folder" as const };

/** What the server has now: its artifact's version and files, who may see it, and the preview keys that still count. */
let server: { version: string; files: Record<string, string>; open: boolean; keys: string[]; ended: Set<string>; person: string };
/** Takes the place of the server's answer. */
let instead: ((path: string, init: RequestInit) => Response | Promise<Response> | undefined) | undefined;
let asked: { path: string; headers: Headers }[];

const json = (value: object, status = 200, more = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...more } });
const file = (body: BodyInit | null, type = "text/plain; charset=utf-8", status = 200, more = {}) => new Response(body, { status, headers: {
  "content-type": type, "content-security-policy": policy, "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "access-control-allow-origin": "*", "cache-control": "no-store", ...more,
} });
function answer(path: string, { headers: sent, body }: RequestInit) {
  const headers = new Headers(sent), { pathname, searchParams } = new URL(path, baseUrl), echo = { "reslope-account": headers.get("reslope-account") ?? "" };
  if (pathname === "/oauth/token") {
    const fields = new URLSearchParams(String(body)), name = fields.get("code") ?? fields.get("refresh_token")!;
    if (fields.has("code")) server.ended.delete(name);
    return server.ended.has(name) ? json({ error: "invalid_grant" }, 400) : json({ access_token: name, refresh_token: name, expires_in: 3600 });
  }
  if (pathname === "/oauth/revoke") return json({});
  if (pathname === "/api/v1/instance") return json({ displayName: "Team", signInEnabled: true, apiVersions: ["1"], features: ["app-session", "app-sign-in-phone", "preview-address"] });
  const known = headers.get("authorization")?.slice(7) ?? headers.get("cookie")?.split("=")[1], person = known && !server.ended.has(known) ? known : undefined;
  if (pathname === "/api/v1/auth/app-session") return person ? json({ account: { id: person } }, 200, { "set-cookie": `__Host-reslope_session=${person}; Path=/` }) : json({}, 401);
  if (pathname === "/api/v1/auth/me") return json({ user: person ? { id: person, email: `${person}@example.test` } : null }, 200, echo);
  const preview = pathname.match(/^\/api\/preview\/report~(\d+)\/(.*)$/);
  if (preview) {
    if (!server.keys.includes(preview[1]!)) return file(`{"error":"file not found"}`, "application/json", 404);
    const name = decodeURIComponent(preview[2]!), found = server.files[name || "index.html"];
    return found === undefined ? file("", "application/json", 404) : file(found, name.endsWith(".html") || !name ? "text/html; charset=utf-8" : /\.pdf$/i.test(name) ? "application/pdf" : undefined);
  }
  if (!person) return json({ code: "session_ended" }, 401, echo);
  if (!server.open) return json({ error: "site not found" }, 404, echo);
  if (pathname.endsWith("/preview-address")) {
    server.keys.push(String(asked.length));
    return json({ url: `${baseUrl}/api/preview/report~${asked.length}/`, versionId: server.version, binding: "same", expiresAt: Date.now() + 30 * 60_000 }, 200, echo);
  }
  if (pathname.endsWith("/export")) return json({ slug: pathname.split("/")[4], versionId: searchParams.get("version"), files: Object.keys(server.files) }, 200, echo);
  throw new Error(`Nobody asks for ${path}`);
}

const real = phone.fetch, never = () => new AbortController().signal;
const settled = () => new Promise(done => setImmediate(() => setImmediate(() => setImmediate(done))));
/** What is on the disk, without the numbered files' own names. */
const disk = (part = "") => [...phone.files.keys()].filter(name => name.startsWith(`documents/copies${part}`));
const library = () => accountsNow()!.libraries[0]!;
const keep = () => keepOffline(library(), report);
const kept = async () => (await copiesFor(library())).map(({ slug, version, person }) => `${slug} ${version} ${person}`);
const read = (name = "") => {
  const [copy] = copiesOf(library().id, server.person), opened = openCopy(folderOf(copy!))!, [number] = JSON.parse(opened.kept).files[name];
  return phone.files.get(`documents/copies/${copy!.account}/${copy!.name}/${number}`);
};
const add = async (person: string) => {
  const { id } = await connections.add({ baseUrl, allowInsecureHttp: false, account: { subject: person }, label: "Team" }, { accessToken: person, refreshToken: person, expiresAt: Date.now() + hour });
  await loadAccounts();
  await settled();
  return id;
};
/** Signs in again to the same library, as this person. */
const again = async (person: string) => {
  phone.browser = async (address, to) => {
    const url = new URL(address), back = url.searchParams.get("return_to"), { searchParams } = back ? new URL(back, url) : url;
    return { type: "success", url: `${to}?${new URLSearchParams({ state: searchParams.get("state")!, iss: baseUrl, code: person })}` };
  };
  return signInTo({ baseUrl, allowInsecureHttp: false, name: "Team" }, library().id).open();
};
const later = (time: number) => mock.timers.setTime(Date.now() + time);
/** An answer that waits until the test lets it go. */
function held() {
  let release = () => {};
  const until = new Promise<void>(done => { release = done; });
  return { until, release: async () => { release(); await settled(); } };
}

beforeEach(async () => {
  mock.timers.enable({ apis: ["Date"], now: start });
  server = { version: "v1", files: { "index.html": "<p>one</p>", "a/ü b.txt": "text" }, open: true, keys: [], ended: new Set(), person: "alex" };
  [asked, instead] = [[], undefined];
  phone.fetch = async (address, init) => {
    const { pathname, search } = new URL(address), path = pathname + search;
    asked.push({ path, headers: new Headers(init.headers) });
    return await instead?.(path, init) ?? answer(path, init);
  };
  await add("alex");
});
afterEach(async () => {
  instead = undefined;
  phone.stuck = phone.ends = phone.unreadable = phone.full = undefined;
  phone.space = undefined;
  for (const { id } of await connections.list()) { await requests.signOut(id); await connections.remove(id); }
  for (const name of phone.files.keys()) if (name.startsWith("documents/shortcut-")) phone.files.delete(name);
  for (const name of disk()) phone.files.delete(name);
  await loadAccounts();
  mock.timers.reset();
  phone.fetch = real;
});

describe("launching an artifact", () => {
  let reply: ((path: string) => Response | undefined) | undefined;
  const target = (id = "site1", owner = "alex") => ({
    id, account: createHash("sha256").update(launchIdentity(owner, id)).digest("hex"), slug: report.slug, versionId: "v1",
  });
  const privateChoice = { title: "Private name", icon: "green", personalized: false } as const;
  const requested: [string, Choice][] = [], disabled: string[] = [];
  const launcher: Placement = {
    supported: async () => true,
    request: async (key, choice) => { requested.push([key, choice]); return "requested"; },
    disable: async key => { disabled.push(key); },
  };
  const save = (choice: Choice = privateChoice, native = launcher, signal = never()) =>
    createShortcut(native, { ...report, library: library() }, choice, signal);
  const read = (key = requested[0]![0]) => openShortcut(launcher, key, never());
  beforeEach(() => {
    disabled.length = requested.length = 0;
    reply = () => json(target());
    // Keep the real session exchange and account guard in the path, including after a reconnect.
    instead = (path, init) => {
      if (path !== ticketPath(report.slug) && !path.startsWith("/api/v1/launch/")) return;
      const response = reply?.(path);
      response?.headers.set("reslope-account", new Headers(init.headers).get("reslope-account") ?? "");
      return response;
    };
  });

  it("gives the OS only an opaque key and opted-in metadata, and resolves each latest version on its own account", async () => {
    assert.equal(await save(), "requested");
    reply = path => path === ticketPath(report.slug) ? json(target("site2")) : undefined;
    assert.equal(await save({ ...privateChoice, personalized: true }), "requested");
    const [[one, choice], [two, other]] = [requested[0]!, requested[1]!];
    assert.deepEqual(choice, { title: "Reslope", icon: "reslope", personalized: false });
    assert.deepEqual(other, { ...privateChoice, personalized: true });
    assert.notEqual(one, two);
    assert.match(one, /^[a-f0-9]{32}$/);
    const record = JSON.parse(String(phone.files.get("documents/shortcut-" + one + ".json")));
    assert.deepEqual(record, { id: "site1", server: baseUrl, account: target().account, versionId: "v1" });
    const original = library().id;
    await add("sam");
    asked.length = 0;
    reply = path => {
      const info = path === lookupPath(target()) ? target() : target("site2");
      return json({ ...info, slug: "moved-" + info.id, title: "Renamed", kind: "folder", versionId: "v2" });
    };
    for (const key of [one, two, one]) {
      const result = await read(key);
      assert.equal(result.state, "read");
      assert.equal(result.library.id, original);
      assert.equal(result.slug, key === one ? "moved-site1" : "moved-site2");
      assert.equal(result.versionId, "v2");
      assert.equal(result.title, "Renamed");
    }
    assert.ok(asked.every(({ path }) => !path.includes("feed")));
    assert.ok(asked.filter(({ path }) => path.startsWith("/api/v1/launch/")).every(({ headers }) => headers.get("reslope-account") === "alex"));
  });

  it("rejects forged identifiers, the wrong subject, a mismatched artifact and a different instance", async () => {
    for (const key of ["../servers", "a".repeat(32), "b".repeat(33)]) assert.equal((await read(key)).state, "invalid");
    reply = () => json(target("site1", "sam"));
    await assert.rejects(save());
    assert.equal(requested.length, 0);
    reply = () => json(target());
    await save();
    reply = () => json(target("site2"));
    assert.equal((await read()).state, "retry");
    const path = "documents/shortcut-" + requested[0]![0] + ".json";
    phone.files.set(path, JSON.stringify({ ...target(), server: baseUrl + "/other" }));
    const count = asked.length;
    assert.equal((await read()).state, "sign-in");
    assert.equal(asked.length, count);
  });

  it("clears only the signed-out person's picker labels, without losing the sign-in route", async () => {
    const hidden: string[][] = [];
    placement.hideNames = async keys => { hidden.push(keys); };
    try {
      await save({ ...privateChoice, personalized: true });
      const one = requested[0]![0];
      // Another person's copy on this server and a second mount with the same subject both stay intact.
      for (const [key, server, subject] of [["1", baseUrl, "sam"], ["2", baseUrl + "/other", "alex"]] as const) {
        phone.files.set("documents/shortcut-" + key.repeat(32) + ".json", JSON.stringify({ ...target("site1", subject), server }));
      }
      assert.equal(await signOut(library().id), true);
      assert.deepEqual(hidden, [[one]]);
      assert.equal((await read(one)).state, "sign-in");
      await add("alex");
      assert.equal((await read(one)).state, "read");
    } finally { delete placement.hideNames; }
  });

  it("resumes only for the original person after account removal and sign-in with a new local id", async () => {
    await save();
    const id = library().id;
    await requests.signOut(id);
    await connections.remove(id);
    await add("sam");
    const count = asked.length;
    assert.deepEqual(await read(), { state: "sign-in", server: baseUrl });
    assert.equal(asked.length, count);
    const fresh = await add("alex");
    assert.notEqual(fresh, id);
    const launch = await read();
    assert.equal(launch.state, "read");
    assert.equal(launch.library.id, fresh);
  });

  it("keeps nothing when unsupported, cancelled or failed before placement", async () => {
    assert.equal(await save(privateChoice, { ...launcher, supported: async () => false }), "unsupported");
    assert.equal(await save(privateChoice, { ...launcher, request: async () => "unsupported" }), "unsupported");
    await assert.rejects(save(privateChoice, { ...launcher, request: async () => { throw new Error("Failed"); } }));
    const end = new AbortController();
    end.abort();
    await assert.rejects(save(privateChoice, launcher, end.signal));
    assert.equal(requested.length, 0);
    assert.ok(![...phone.files.keys()].some(name => name.startsWith("documents/shortcut-")));
  });

  it("uses a kept copy when the shortcut lookup stalls, but never on cancellation", async () => {
    await save();
    assert.deepEqual(await keepOffline(library(), report), { ok: true });
    const now = Date.now();
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date", "setTimeout"], now });
    for (const cancel of [true, false]) {
      const controller = new AbortController(), waiting = Promise.withResolvers<void>();
      instead = (path, { signal }) => {
        if (path !== lookupPath(target())) return;
        waiting.resolve();
        return new Promise<Response>((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason), { once: true }));
      };
      const pending = openShortcut(launcher, requested[0]![0], controller.signal);
      await waiting.promise;
      if (cancel) controller.abort();
      else mock.timers.tick(12_000);
      const result = await pending;
      if (cancel) assert.equal(result.state, "retry");
      else {
        assert.equal(result.state, "read");
        assert.ok(result.copyFirst);
      }
    }
  });

  it("opens only the authorized offline copy and rejects it after a server refusal or malformed answer", async () => {
    await save();
    await save();
    const offline = () => { throw new TypeError("Network request failed"); };
    reply = offline;
    assert.equal((await read()).state, "retry");
    assert.deepEqual(await keepOffline(library(), report), { ok: true });
    reply = offline;
    const result = await read();
    assert.equal(result.state, "read");
    assert.ok(result.copyFirst);
    reply = () => json({ ...target(), account: "wrong" });
    assert.equal((await read()).state, "retry");
    reply = () => json({}, 404);
    assert.equal((await read()).state, "missing");
    assert.deepEqual(new Set(disabled), new Set(requested.map(([key]) => key)));
    reply = offline;
    assert.equal((await read()).state, "retry");
    assert.equal((await read(requested[1]![0])).state, "retry");
  });
});

describe("keeping a copy", () => {
  it("brings every file with its headers, and asks for them without the account", async () => {
    const sizes: number[] = [];
    const end = subscribeCopies(() => { const size = makingOf(library().id, "report"); if (size !== undefined) sizes.push(size); });
    assert.deepEqual(await keep(), { ok: true });
    end();
    assert.deepEqual([await kept(), read(), read("a/ü b.txt"), sizes[0], sizes.at(-1), makingOf(library().id, "report"), disk("-loose")], [["report v1 alex"], "<p>one</p>", "text", 0, 24, undefined, []]);
    const files = asked.filter(({ path }) => path.startsWith("/api/preview/"));
    assert.equal(files.length, 3);
    for (const { headers } of files) for (const name of ["cookie", "authorization", "reslope-account"]) assert.equal(headers.get(name), null);
  });

  it("takes the place of the earlier one only when it is whole", async () => {
    await keep();
    server.version = "v2";
    server.files["index.html"] = "<p>two</p>";
    instead = path => path.includes("%C3%BC") ? new Response("", { status: 500 }) : undefined;
    assert.deepEqual([await keep(), await kept(), read()], [{ ok: false, reason: "problem" }, ["report v1 alex"], "<p>one</p>"]);
    instead = undefined;
    assert.deepEqual([await keep(), await kept(), read(), disk("-loose")], [{ ok: true }, ["report v2 alex"], "<p>two</p>", []]);
    assert.equal(disk("/").filter(name => name.endsWith("about.json")).length, 1);
  });

  it("ends when a passcode opens the artifact: the copy goes, also one on its way, and no card or list makes a new one", async () => {
    const unlock = () => enterPasscode(library(), "report", "HARBOUR", never()), gate = held();
    await keep();
    let status = 403;
    instead = path => path.endsWith("/unlock") ? json({ error: "Incorrect passcode" }, status) : undefined;
    assert.deepEqual([await unlock(), await kept()], ["wrong", ["report v1 alex"]]);
    instead = async path => path.endsWith("/unlock") ? json({}, status) : path.includes("%C3%BC") ? gate.until.then(() => undefined as never) : undefined as never;
    const making = keep();
    await settled();
    status = 200;
    assert.deepEqual([await unlock(), isUnlocked(library(), "report"), disk("/")], ["open", true, []]);
    await gate.release();
    assert.deepEqual([await making, disk("/")], [{ ok: false, reason: "stopped" }, []]);
    asked = [];
    assert.deepEqual([await keep(), await keepOffline(library(), report, "v1"), asked, disk("/")], [{ ok: false, reason: "problem" }, { ok: false, reason: "problem" }, [], []]);
  });

  it("says that the server refuses it if only a link shows the page, and keeps nothing", async () => {
    instead = path => path.includes("/export?") ? json({ error: "site not found" }, 404) : undefined;
    assert.deepEqual([await keep(), disk()], [{ ok: false, reason: "missing" }, []]);
  });

  it("ends if another version comes with a new address, or the list is of another one", async () => {
    // The address has ended, and there is a newer version meanwhile.
    instead = path => {
      if (!path.includes("%C3%BC")) return;
      server.keys = [];
      server.version = "v2";
    };
    assert.deepEqual([await keep(), await kept()], [{ ok: false, reason: "problem" }, []]);
    instead = path => path.includes("/export") ? json({ slug: "report", versionId: "v9", files: ["index.html"] }) : undefined;
    assert.deepEqual([await keep(), await kept(), disk()], [{ ok: false, reason: "problem" }, [], []]);
  });

  it("goes on under a new address of the same version, and opens under both", async () => {
    let first = true;
    instead = path => { if (first && path.includes("%C3%BC")) { first = false; server.keys = []; } return undefined; };
    assert.deepEqual(await keep(), { ok: true });
    const [copy] = await copiesFor(library());
    assert.equal(JSON.parse(openCopy(folderOf(copy!))!.kept).roots.length, 2);
  });

  it("begins a package at the page that its address leads to, and leaves out what the server shows to nobody", async () => {
    server.files = { "docs/start page.html": "<p>start</p>", "tool.sh": "x" };
    const root = (path: string) => path.slice(0, path.lastIndexOf("/", 40) + 1);
    instead = path => /report~\d+\/$/.test(path) ? file(null, "text/plain", 307, { location: `${root(path)}docs%2Fstart%20page.html` }) : path.endsWith("tool.sh") ? file("{}", "application/json", 415) : undefined;
    assert.deepEqual(await keep(), { ok: true });
    const opened = openCopy(folderOf((await copiesFor(library()))[0]!))!;
    assert.ok(opened.path.endsWith("/docs/start%20page.html"));
    assert.deepEqual(Object.keys(JSON.parse(opened.kept).files), ["docs/start page.html", ""]);
    for (const location of ["https://evil.example.test/x", "/api/preview/other/docs%2Fstart%20page.html", "none.html"]) {
      instead = path => /report~\d+\/$/.test(path) ? file(null, "text/plain", 307, { location }) : undefined;
      assert.deepEqual(await keep(), { ok: false, reason: "problem" }, location);
    }
  });

  it("does not take a file whose headers are not the server's", async () => {
    for (const more of [{ "content-security-policy": "sandbox allow-same-origin allow-scripts" }, { "access-control-allow-origin": baseUrl }]) {
      instead = path => path.includes("%C3%BC") ? file("x", undefined, 200, more) : undefined;
      assert.deepEqual([await keep(), disk()], [{ ok: false, reason: "problem" }, []]);
    }
  });

  it("is never in an iPhone's backup, not even while it is made", async () => {
    const mark = phone.leftOut, system = Platform.OS;
    Platform.OS = "ios";
    try {
      phone.leftOut = [];
      instead = path => { if (path.startsWith("/api/preview/")) assert.deepEqual(phone.leftOut.map(folder => folder.split("/").filter(Boolean).at(-1)), ["copies", "copies-loose"]); return undefined; };
      assert.deepEqual(await keep(), { ok: true });
      phone.leftOut.push = () => { throw new Error("The phone cannot mark it"); };
      for (const name of disk()) phone.files.delete(name);
      assert.deepEqual([await keep(), disk()], [{ ok: false, reason: "problem" }, []]);
    } finally { phone.leftOut = mark; Platform.OS = system; }
  });

  it("stops when the person wants that, and for a phone without room", async () => {
    instead = path => { if (path.includes("%C3%BC")) stopMaking(library().id, "report"); return undefined; };
    assert.deepEqual([await keep(), await kept(), disk()], [{ ok: false, reason: "stopped" }, [], []]);
    instead = undefined;
    phone.space = 1000;
    assert.deepEqual([await keep(), disk()], [{ ok: false, reason: "room" }, []]);
  });

  it("stops also in the last moment, before the copy counts", async () => {
    const { get } = connections, whole = () => disk("-loose").length > 2;
    connections.get = async id => { const found = await get(id); if (whole()) stopMaking(id, "report"); return found; };
    try { assert.deepEqual([await keep(), await kept()], [{ ok: false, reason: "stopped" }, []]); } finally { connections.get = get; }
  });

  it("goes on alone: a second one of the same artifact does not begin", async () => {
    const last = held();
    instead = path => path.includes("%C3%BC") ? last.until.then(() => file("text")) : undefined;
    const first = keep();
    await settled();
    assert.equal((await keep()).ok, false);
    await last.release();
    assert.deepEqual([await first, await kept(), await keep()], [{ ok: true }, ["report v1 alex"], { ok: true }]);
  });

  it("takes only the version that was asked for", async () => {
    assert.deepEqual([await keepOffline(library(), report, "v0"), disk()], [{ ok: false, reason: "problem" }, []]);
  });

  it("counts the others again before the copy counts", async () => {
    await keep();
    const about = disk("/").find(name => name.endsWith("about.json"))!, last = held();
    // 30 bytes are left, and each copy has 24.
    phone.files.set(about, JSON.stringify({ ...JSON.parse(phone.files.get(about)!), size: 1024 ** 3 - 30 }));
    instead = path => path.includes("%C3%BC") ? last.until.then(() => file("text")) : undefined;
    const slow = keepOffline(library(), { ...report, slug: "slow" });
    await settled();
    instead = undefined;
    assert.deepEqual(await keepOffline(library(), { ...report, slug: "quick" }), { ok: true });
    await last.release();
    assert.deepEqual([await slow, (await kept()).length], [{ ok: false, reason: "room" }, 2]);
  });

  it("looks at the free space while a long file comes, and a full disk is no room", async () => {
    let came = 0;
    instead = path => path.includes("%C3%BC") ? file(new ReadableStream({ pull(stream) {
      if (++came === 2) phone.space = 1000;
      if (came < 6) stream.enqueue(new Uint8Array(5 * 1024 ** 2)); else stream.close();
    } }, { highWaterMark: 0 })) : undefined;
    assert.deepEqual([await keep(), came, disk()], [{ ok: false, reason: "room" }, 2, []]);
    instead = path => { if (path.includes("%C3%BC")) { phone.full = true; phone.space = 1000; } return undefined; };
    phone.space = undefined;
    assert.deepEqual(await keep(), { ok: false, reason: "room" });
  });

  it("takes no more than the person allows, and a lower limit deletes nothing", async () => {
    await keep();
    const about = disk("/").find(name => name.endsWith("about.json"))!;
    phone.files.set(about, JSON.stringify({ ...JSON.parse(phone.files.get(about)!), size: 600 * 1024 ** 2 }));
    const other = () => keepOffline(library(), { ...report, slug: "other" });
    try {
      setOfflineLimit(offlineLimits[0]);
      assert.deepEqual([await other(), await kept()], [{ ok: false, reason: "room" }, ["report v1 alex"]]);
      setOfflineLimit(offlineLimits[1]);
      assert.deepEqual(await other(), { ok: true });
    } finally { setOfflineLimit(offlineLimits[1]); }
    assert.deepEqual([countCopies(library().id), usedByCopies()], [2, 600 * 1024 ** 2 + 24]);
  });

  it("knows its kind and picture, and one from before that is a web page", async () => {
    await keepOffline(library(), { ...report, cover: "v1.p2" });
    const about = disk("/").find(name => name.endsWith("about.json"))!, look = async () => (await copiesFor(library())).map(({ kind, cover }) => [kind, cover]);
    assert.deepEqual(await look(), [["folder", "v1.p2"]]);
    const { kind: _kind, cover: _cover, ...older } = JSON.parse(phone.files.get(about)!);
    phone.files.set(about, JSON.stringify(older));
    assert.deepEqual(await look(), [["single", undefined]]);
  });

  describe("of a document", () => {
    const document = () => keepOffline(library(), { ...report, kind: "document" });
    it("brings only the PDF that the server shows", async () => {
      for (const [files, wanted] of [[["index.html", "original/Plan.PDF"], "original/Plan.PDF"], [["index.html", "original/slides.pptx", "preview.pdf"], "preview.pdf"]] as const) {
        server.files = Object.fromEntries(files.map(name => [name, `the bytes of ${name}`]));
        asked.length = 0;
        assert.deepEqual([await document(), read(), asked.filter(({ path }) => path.startsWith("/api/preview/")).map(({ path }) => path.split("/").slice(4).join("/"))], [{ ok: true }, `the bytes of ${wanted}`, [wanted]]);
      }
    });
    it("keeps nothing without a PDF, or if the server says that it is something else", async () => {
      server.files = { "index.html": "<p>Download</p>", "original/brief.docx": "PK" };
      assert.deepEqual([await document(), disk("/")], [{ ok: false, reason: "problem" }, []]);
      server.files = { "index.html": "", "original/page.pdf": "<script>" };
      instead = path => path.endsWith("page.pdf") ? file("<script>", "text/html; charset=utf-8") : undefined;
      assert.deepEqual([await document(), disk("/"), disk("-loose")], [{ ok: false, reason: "problem" }, [], []]);
    });
  });
});

describe("an app that was ended", () => {
  it("while it kept a copy: the start clears what there is, and the earlier copy stays", async () => {
    await keep();
    const before = new Map(phone.files);
    server.version = "v2";
    let half: Map<string, string> | undefined;
    instead = path => { if (path.includes("%C3%BC")) half = new Map(phone.files); return undefined; };
    await keep();
    assert.ok([...half!.keys()].some(name => name.startsWith("documents/copies-loose/")));
    phone.files.clear();
    for (const [name, text] of half!) phone.files.set(name, text);
    tidyCopies();
    assert.deepEqual([await kept(), read(), disk("-loose"), disk("/").length], [["report v1 alex"], "<p>one</p>", [], [...before.keys()].filter(name => name.startsWith("documents/copies/")).length]);
  });

  it("before the last step: nothing of the new one counts", async () => {
    phone.ends = true;
    assert.deepEqual([(await keep()).ok, await kept()], [false, []]);
  });

  it("between a new copy and the end of the older one: only the new one is there", async () => {
    await keep();
    server.version = "v2";
    later(1);
    const before = [...phone.files].filter(([name]) => name.startsWith("documents/copies/"));
    await keep();
    for (const [name, text] of before) phone.files.set(name, text);
    assert.deepEqual(await kept(), ["report v2 alex"]);
    assert.equal(disk("/").filter(name => name.endsWith("about.json")).length, 1);
  });

  it("the same if the phone's clock went back meanwhile", async () => {
    await keep();
    server.version = "v2";
    later(-5 * 60_000);
    const before = [...phone.files].filter(([name]) => name.startsWith("documents/copies/"));
    await keep();
    for (const [name, text] of before) phone.files.set(name, text);
    assert.deepEqual(await kept(), ["report v2 alex"]);
  });

  it("while it deleted: the copy is out of its place already, and the start does the rest", async () => {
    await keep();
    phone.stuck = true;
    removeCopy(library().id, "report");
    assert.deepEqual([await kept(), disk("/"), disk("-loose").length > 0], [[], [], true]);
    tidyCopies();
    phone.stuck = false;
    tidyCopies();
    assert.deepEqual(disk(), []);
  });
});

describe("a start without a network", () => {
  it("has the copies of who is signed in, and deletes none", async () => {
    await keep();
    instead = () => { throw new Error("No route"); };
    later(9 * 24 * hour);
    await loadAccounts();
    await settled();
    await checkCopies();
    assert.deepEqual([library().expired, await kept()], [false, ["report v1 alex"]]);
  });
});

describe("signing out", () => {
  it("deletes the copies before the server hears of it", async () => {
    await keep();
    let there: string[] | undefined;
    instead = path => { if (path === "/oauth/revoke") there = disk(); return undefined; };
    assert.equal(await signOut(library().id), true);
    assert.deepEqual([there, disk()], [[], []]);
  });

  it("ends a copy that is coming, and none is left", async () => {
    let went: Promise<boolean> | undefined;
    instead = path => { if (path.includes("%C3%BC")) went ??= signOut(library().id); return undefined; };
    assert.deepEqual(await keep(), { ok: false, reason: "stopped" });
    assert.deepEqual([await went, disk()], [true, []]);
  });

  it("does not happen if the phone can neither move the copies away nor delete them", async () => {
    await keep();
    const { id } = library();
    phone.ends = phone.stuck = true;
    assert.equal(await signOut(id), false);
    phone.ends = phone.stuck = false;
    assert.deepEqual([(await connections.list()).map(each => each.id), await kept()], [[id], ["report v1 alex"]]);
  });
});

describe("another person", () => {
  it("on the same server has their own copies", async () => {
    await keep();
    await add("sam");
    const [alex, sam] = accountsNow()!.libraries;
    assert.deepEqual([await copiesFor(sam!), await kept()], [[], ["report v1 alex"]]);
    assert.deepEqual(await keepOffline(sam!, report), { ok: true });
    await signOut(alex!.id);
    assert.deepEqual((await copiesFor(sam!)).map(({ person }) => person), ["sam"]);
  });

  it("in place of the first one never sees that one's copies, nor gets one that was on its way", async () => {
    await keep();
    const { id } = library(), { get } = connections;
    instead = path => { if (path.includes("%C3%BC")) connections.get = async each => ({ ...(await get(each))!, account: { subject: "sam" } }); return undefined; };
    try {
      server.version = "v2";
      assert.equal((await keep()).ok, false);
      assert.deepEqual([await copiesFor({ ...library(), id }), disk()], [[], []]);
    } finally { connections.get = get; }
  });
});

describe("the list of accounts", () => {
  it("takes the copies of accounts that are not in it, but only if it is whole", async () => {
    await keep();
    const list = phone.files.get("documents/servers.json")!, there = disk();
    for (const damaged of ["", "{", "null", `{"version":1}`, `{"version":2,"connections":[]}`, `{"version":1,"connections":[{}]}`, `{"version":1,"connections":[{"id":"../x"}]}`]) {
      phone.files.set("documents/servers.json", damaged);
      await dropUnnamedSecrets();
      assert.deepEqual(disk(), there, damaged);
    }
    phone.files.delete("documents/servers.json");
    await dropUnnamedSecrets();
    assert.deepEqual(disk(), there);
    const { connections: [row], currentId } = JSON.parse(list), other = { ...row, id: "other" }, secrets = [...phone.secrets.keys()];
    const wrong = { "a selection that is not there": { connections: [other], currentId }, "no selection": { connections: [other], currentId: null }, "a row without a server": { connections: [{ ...other, baseUrl: undefined }], currentId: "other" },
      "one good row and one that is not": { connections: [other, { id: currentId }], currentId: "other" }, "the same row twice": { connections: [other, other], currentId: "other" }, "a selection of nothing": { connections: [], currentId } };
    for (const [what, damaged] of Object.entries(wrong)) {
      phone.files.set("documents/servers.json", JSON.stringify({ version: 1, ...damaged }));
      await dropUnnamedSecrets();
      assert.deepEqual([disk(), [...phone.secrets.keys()]], [there, secrets], what);
    }
    phone.files.set("documents/servers.json", list);
    await dropUnnamedSecrets();
    assert.deepEqual(disk(), there);
    phone.files.set("documents/servers.json", JSON.stringify({ version: 1, connections: [other], currentId: "other" }));
    await dropUnnamedSecrets();
    assert.deepEqual(disk(), []);
    phone.files.set("documents/servers.json", list);
  });
});

describe("a sign-in that the server has ended", () => {
  const end = () => { server.ended.add("alex"); later(9 * 24 * hour); };

  it("takes the copies, also if nobody waits for the answer any more", async () => {
    await keep();
    end();
    const caller = new AbortController();
    let release = () => {};
    const held = new Promise<void>(done => { release = done; });
    instead = path => path === "/oauth/token" ? held.then(() => json({ error: "invalid_grant" }, 400)) : undefined;
    const asking = requests.fetchFor(library().id)(`${baseUrl}/api/v1/artifacts/report/preview-address`, { signal: caller.signal }).then(() => "an answer", () => "gave up");
    await settled();
    caller.abort();
    assert.deepEqual([await asking, (await kept()).length], ["gave up", 1]);
    release();
    await settled();
    assert.deepEqual(disk(), []);
  });

  it("takes them also if the phone cannot move them away", async () => {
    await keep();
    end();
    phone.ends = true;
    await signIn.keepAlive(library().id);
    assert.deepEqual(disk(), []);
  });

  it("shows none while nobody is signed in, and has them again afterwards", async () => {
    await keep();
    const secrets = new Map(phone.secrets);
    phone.secrets.clear();
    await loadAccounts();
    assert.deepEqual([library().expired, await kept(), disk().length > 0], [true, [], true]);
    for (const [name, secret] of secrets) phone.secrets.set(name, secret);
    await loadAccounts();
    assert.deepEqual(await kept(), ["report v1 alex"]);
  });

  it("leaves them for every other answer", async () => {
    await keep();
    end();
    for (const answer of [() => json({ error: "invalid_client" }, 401), () => json({ error: "invalid_grant" }, 403), () => json({ error: "other" }, 400), () => new Response("<html>", { status: 400 }), () => new Response("", { status: 502 }), () => { throw new Error("No route"); }]) {
      instead = path => path === "/oauth/token" ? answer() : undefined;
      await signIn.keepAlive(library().id);
      assert.equal((await kept()).length, 1);
    }
    // Signed out in the browser, but the approval still stands.
    instead = path => path === "/api/v1/auth/app-session" ? json({}, 403) : undefined;
    await requests.fetchFor(library().id)(`${baseUrl}/api/v1/auth/me`).catch(() => {});
    assert.equal((await kept()).length, 1);
  });

  it("says so too late to touch what a new sign-in keeps", async () => {
    end();
    let release = () => {};
    const held = new Promise<void>(done => { release = done; });
    let first = true;
    instead = path => { if (path !== "/oauth/token" || !first) return; first = false; return held.then(() => json({ error: "invalid_grant" }, 400)); };
    const old = signIn.keepAlive(library().id), back = again("alex");
    await settled();
    release();
    assert.deepEqual([(await old).ok, await back], [false, { ok: true }]);
    assert.deepEqual([await keep(), await kept()], [{ ok: true }, ["report v1 alex"]]);
    await settled();
    assert.deepEqual(await kept(), ["report v1 alex"]);
  });
});

describe("access that was lost", () => {
  beforeEach(async () => { await keep(); });

  it("is not all that the question tells: also whether the server has another version, until that one is kept", async () => {
    const [copy] = await copiesFor(library());
    later(2 * hour);
    await checkCopies();
    assert.equal(isOutdated(copy!), false);
    server.version = "v2";
    later(2 * hour);
    await checkCopies();
    assert.equal(isOutdated(copy!), true);
    await keep();
    assert.deepEqual((await copiesFor(library())).map(copy => [copy.version, isOutdated(copy)]), [["v2", false]]);
  });

  it("takes the copy on the server's own word", async () => {
    await checkCopies();
    assert.equal((await kept()).length, 1);
    server.open = false;
    // It has just said yes.
    await checkCopies();
    assert.equal((await kept()).length, 1);
    later(hour);
    await checkCopies();
    assert.deepEqual(disk(), []);
  });

  it("takes it also when the open page asks, at once and with one that is coming", async () => {
    await checkCopies();
    const last = held();
    server.version = "v2";
    instead = path => path.includes("%C3%BC") ? last.until.then(() => file("text")) : undefined;
    const coming = keep();
    await settled();
    server.open = false;
    assert.deepEqual([await isGone(library(), "report", never()), disk("/")], [true, []]);
    await last.release();
    assert.deepEqual([await coming, disk()], [{ ok: false, reason: "stopped" }, []]);
  });

  it("leaves it when the open page asks about a version that only a link shows, and a no to that ends no other question", async () => {
    const gone = () => json({ error: "site not found" }, 404, { "reslope-account": "alex" });
    instead = path => path.endsWith("/preview-address?v=v0") ? gone() : undefined;
    assert.deepEqual(await Promise.all([isGone(library(), "report", never(), "v0"), isGone(library(), "report", never())]), [true, false]);
    assert.equal((await kept()).length, 1);
  });

  it("asks again after a removal that failed", async () => {
    server.open = false;
    phone.ends = phone.stuck = true;
    await checkCopies();
    assert.equal((await kept()).length, 1);
    phone.ends = phone.stuck = undefined;
    await checkCopies();
    assert.deepEqual(disk(), []);
  });

  it("does not come from an answer that is older than the sign-in, or than another answer", async () => {
    const gone = () => json({ error: "site not found" }, 404, { "reslope-account": "alex" });
    for (const between of [() => again("alex"), () => isGone(library(), "report", never())]) {
      const old = held();
      let first = true;
      instead = path => { if (!first || !path.endsWith("/preview-address")) return; first = false; return old.until.then(gone); };
      const asking = isGone(library(), "report", never());
      await settled();
      await between();
      await old.release();
      assert.deepEqual([await asking, (await kept()).length], [false, 1]);
    }
  });

  it("is asked about every copy, unless the server says nothing at all", async () => {
    later(1);
    assert.deepEqual(await keepOffline(library(), { ...report, slug: "newer" }), { ok: true });
    server.open = false;
    const echo = { "reslope-account": "alex" }, about = (answer: () => Response) => (path: string) => path.includes("/newer/preview-address") ? answer() : undefined;
    for (const answer of [() => json({ error: "slow down" }, 429, echo), () => json({ code: "other" }, 401, echo), () => { throw new Error("No route"); }]) {
      instead = about(answer);
      asked.length = 0;
      await checkCopies();
      assert.deepEqual([(await kept()).length, asked.some(({ path }) => path.includes("/report/"))], [2, false]);
    }
    instead = about(() => new Response("<h1>Blocked</h1>", { status: 403, headers: { "content-type": "text/html" } }));
    await checkCopies();
    assert.deepEqual(await kept(), ["newer v1 alex"]);
  });

  it("is not known behind a firewall that also blocks new sessions: the library stays open", async () => {
    const html = () => new Response("<h1>Blocked</h1>", { status: 403, headers: { "content-type": "text/html" } });
    instead = path => path.endsWith("/preview-address") ? json({ code: "session_ended" }, 401) : path.endsWith("/auth/me") ? json({ user: null }) : path.endsWith("/app-session") ? html() : undefined;
    assert.deepEqual([await isGone(library(), "report", never()), library().expired, (await kept()).length], [false, false, 1]);
  });

  it("leaves it for everything else", async () => {
    const echo = { "reslope-account": "alex" }, me = (user: object | null, more = echo) => (path: string) => path.endsWith("/preview-address") ? json({ error: "site not found" }, 404, echo) : path.endsWith("/auth/me") ? json({ user }, 200, more) : undefined;
    const all: Record<string, typeof instead> = {
      "a firewall's 404": path => path.endsWith("/preview-address") ? new Response("<h1>Not found</h1>", { status: 404, headers: { "content-type": "text/html" } }) : undefined,
      "a firewall's 404 as JSON": path => path.endsWith("/preview-address") ? json({ error: "not found" }, 404) : undefined,
      "with more to say": path => path.endsWith("/preview-address") ? json({ error: "site not found", portal: "x" }, 404, echo) : undefined,
      "a 403": path => path.endsWith("/preview-address") ? json({ error: "site not found" }, 403, echo) : undefined,
      "a redirect": path => path.endsWith("/preview-address") ? new Response("", { status: 302, headers: { location: "/login", ...echo } }) : undefined,
      "too many questions": path => path.endsWith("/preview-address") ? json({ error: "slow down" }, 429, echo) : undefined,
      "a server in trouble": path => path.endsWith("/preview-address") ? json({ error: "site not found" }, 500, echo) : undefined,
      "no network": () => { throw new Error("No route"); },
      "nobody signed in": me(null), "somebody else": me({ id: "sam" }), "an answer without the account": me({ id: "alex" }, { "reslope-account": "" }),
    };
    for (const [what, answer] of Object.entries(all)) {
      instead = answer;
      await checkCopies();
      assert.equal((await kept()).length, 1, what);
    }
  });
});

describe("automatic copies of sidebar pins", () => {
  const pin = { ...report, own: false, page: "/s/report", updatedAt: 1, official: false, pinned: true };
  it("keeps the full version without changing manual saves, refreshes it atomically and drops only the pin on unpin", async () => {
    const here = library();
    await keepOffline(here, report);
    server.version = "v2";
    await cachePins(here, [pin]);
    const cached = (await pinnedCopies(here))[0]!;
    assert.equal(cached.version, "v2");
    assert.ok(openCopy(folderOf(cached)));
    assert.equal((await copiesFor(here))[0]?.version, "v1");
    asked = [];
    await cachePins(here, [pin]);
    assert.equal(asked.length, 0);
    const changed = { ...pin, updatedAt: 2 };
    server.version = "v3";
    instead = path => path.includes("/export") ? json({}, 500) : undefined;
    await cachePins(here, [changed]);
    assert.equal((await pinnedCopies(here))[0]?.version, "v2");
    instead = undefined;
    await cachePins(here, [changed]);
    assert.equal((await pinnedCopies(here))[0]?.version, "v3");
    await cachePins(here, []);
    assert.deepEqual(await pinnedCopies(here), []);
    assert.equal((await copiesFor(here))[0]?.version, "v1");
  });

  it("goes with the manual copy once a passcode opens the artifact, and the sidebar makes no new one", async () => {
    const here = library();
    await keepOffline(here, report);
    await cachePins(here, [pin]);
    assert.equal((await pinnedCopies(here)).length, 1);
    instead = path => path.endsWith("/unlock") ? json({}) : undefined;
    assert.equal(await enterPasscode(here, "report", "HARBOUR", never()), "open");
    asked = [];
    await cachePins(here, [pin]);
    assert.deepEqual([await pinnedCopies(here), await copiesFor(here), asked, disk("/")], [[], [], [], []]);
  });

  it("checks the requested official version and the account, and forgets a revoked pin", async () => {
    const here = library();
    await cachePins(here, [{ ...pin, page: "/s/report?version=v2" }]);
    assert.deepEqual(await pinnedCopies(here), []);
    await cachePins(here, [pin]);
    assert.equal((await pinnedCopies(here)).length, 1);
    const sam = await add("sam");
    assert.deepEqual(await pinnedCopies(accountsNow()!.libraries.find(each => each.id === sam)!), []);
    server.open = false;
    await checkCopies();
    assert.deepEqual(await pinnedCopies(here), []);
  });

  it("cancels an in-flight download on unpin and never restores one after sign-out", async () => {
    const here = library(), heldFile = held();
    instead = (path, init) => path.includes("/api/preview/") ? heldFile.until.then(() => answer(path, init)) : undefined;
    const caching = cachePins(here, [pin]);
    await settled();
    await cachePins(here, []);
    await heldFile.release();
    await caching;
    assert.deepEqual(await pinnedCopies(here), []);
    await cachePins(here, [pin]);
    assert.equal((await pinnedCopies(here)).length, 1);
    await signOut(here.id);
    assert.equal(countCopies(here.id), 0);
  });
});
