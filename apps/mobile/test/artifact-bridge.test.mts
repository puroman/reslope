import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { RequestError } from "@reslope/connections/requests";
import { build, built } from "../scripts/frame.mjs";
import { openBridge, pageAround, type Saving, type ToPage } from "../src/artifact-bridge.ts";

const baseUrl = "https://team.example.test/reslope", nonce = "one-time value", binding = "b".repeat(64), key = "a".repeat(32);
const address = { url: `${baseUrl}/api/preview/trip~v3.key/`, versionId: "v 1", binding: "reader" };
const set = { action: "set", path: "votes/me", data: { yes: true } };
const place = { kind: "html", schemaVersion: 1, selector: "h1", quote: { exact: "Votes" }, viewport: { width: 390, height: 700 } };
const file = { op: "save", name: "votes.csv", size: 9 };
const wait = (time = 0) => new Promise(done => setTimeout(done, time));

let sent: { address: string; init: RequestInit }[], told: ToPage[], links: string[], shows: number, lates: number, empty: boolean[], last: number, composes: unknown[][], comments: unknown[], opens: boolean, publishes: number, saves: string[], offers: string[], givePlace: () => Promise<Saving | undefined>;
let answer: (init: RequestInit) => Promise<Response>, bridge: ReturnType<typeof openBridge>;
const say = (message: object) => { bridge.hear(JSON.stringify({ nonce, id: ++last, ...message })); return wait(); };
const count = () => sent.length;

const open = () => {
  last = 0;
  bridge = openBridge({
    baseUrl, slug: "a trip/..", address, nonce, onLink: link => { links.push(link); }, onCompose: (...place) => { composes.push(place); return opens; }, onComments: said => { comments.push(said); }, onPublish: () => { publishes++; }, onFile: path => { offers.push(path); },
    onSave: (name, size, signal) => { saves.push(`ask ${name} ${size}`); signal.addEventListener("abort", () => saves.push("stopped")); return givePlace(); }, onShow: () => { shows++; }, onLate: () => { lates++; }, onEmpty: left => { empty.push(left); },
    send: async (to, init = {}) => { sent.push({ address: String(to), init }); return answer(init); },
    run: script => { new Function("artifactPage", script)((message: ToPage) => { told.push(message); }); },
  });
};
beforeEach(() => {
  sent = []; told = []; comments = []; links = []; empty = []; composes = []; saves = []; offers = []; opens = true; shows = lates = publishes = 0;
  answer = async () => Response.json({ document: null });
  open();
});
afterEach(() => { bridge.close(); mock.timers.reset(); });

describe("a comment that the page asks for", () => {
  it("goes to the app and not to the server, and the page hears only whether the comments opened", async () => {
    await say({ op: "compose", file: "more/a.html", target: place });
    opens = false;
    await say({ op: "compose", file: "index.html" });
    assert.deepEqual([composes, told, count()], [[["more/a.html", place], ["index.html", undefined]], [{ id: 1, status: 200 }, { id: 2 }], 0]);
    bridge.close();
    await say({ op: "compose", file: "index.html" });
    assert.equal(composes.length, 2);
  });
});

describe("what the script for comments says", () => {
  it("goes to the app as it is, and the app's questions to the script", async () => {
    await say({ op: "comments", turn: 0, said: [{ event: { type: "ready" } }] });
    await say({ op: "comments", turn: 0, said: null });
    assert.deepEqual([comments, told, count()], [[[{ event: { type: "ready" } }], null], [], 0]);
    for (const said of [undefined, "text", {}]) await say({ op: "comments", turn: 0, said });
    assert.equal(comments.length, 2);
    told.length = 0;
    const command = { protocol: "artifact-comments", schemaVersion: 1, channelId: "c", scope: { siteId: "this", versionId: "this", entry: { kind: "main" } }, command: { type: "cancel" } } as const;
    bridge.comments(command);
    bridge.comments(null);
    assert.deepEqual(told, [{ comments: command, turn: 0 }, { comments: null, turn: 0 }]);
  });

  it("is not heard any more once the app has something else to ask, whenever it comes", async () => {
    bridge.comments(null);
    for (const said of [null, [{ event: { type: "ready" } }]]) await say({ op: "comments", turn: 0, said });
    for (const turn of [undefined, 2, "1"]) await say({ op: "comments", turn, said: null });
    assert.deepEqual(comments, []);
    await say({ op: "comments", turn: 1, said: null });
    assert.deepEqual(comments, [null]);
  });
});

describe("a file that the page saves", () => {
  const part = 192 * 1024, soon = () => new Promise(done => setImmediate(done)), base64 = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");
  let keep: () => Promise<boolean>;
  const hear = async (message: object) => { bridge.hear(JSON.stringify({ nonce, id: ++last, ...message })); await soon(); return told.at(-1); };
  const next = (save: number, at: number, bytes: number) => hear({ op: "part", save, at, data: base64(bytes) });
  beforeEach(() => {
    keep = async () => true;
    givePlace = async () => ({ add: base64 => { saves.push(`${Buffer.from(base64, "base64").length}`); }, keep: () => { saves.push("keep"); return keep(); }, drop: () => { saves.push("drop"); } });
  });

  it("comes in parts after the person has agreed, and goes to the system once it is as long as they were told", async () => {
    assert.deepEqual(await hear({ ...file, size: 2 * part + 5 }), { id: 1, status: 200 });
    assert.deepEqual([await next(1, 0, part), await next(1, part, part)], [{ id: 2, status: 202 }, { id: 3, status: 202 }]);
    assert.ok(!saves.includes("keep"));
    assert.deepEqual(await next(1, 2 * part, 5), { id: 4, status: 200 });
    assert.deepEqual([saves, count()], [[`ask votes.csv ${2 * part + 5}`, `${part}`, `${part}`, "5", "keep"], 0]);
    // One of no length has a part too. The person can still close the system's sheet.
    keep = async () => false;
    await hear({ ...file, size: 0 });
    assert.deepEqual(await next(5, 0, 0), { id: 6, status: 403 });
    keep = async () => { throw new Error("No space left"); };
    await hear(file);
    assert.deepEqual([await next(7, 0, 9), saves.at(-1)], [{ id: 8 }, "drop"]);
  });

  it("gets no place without a yes, and only one at a time", async () => {
    givePlace = async () => undefined;
    assert.deepEqual([await hear(file), await next(1, 0, 9)], [{ id: 1, status: 403 }, { id: 2 }]);
    givePlace = async () => { throw new Error("No space left"); };
    assert.deepEqual(await hear(file), { id: 3 });
    givePlace = () => new Promise(() => {});
    await hear(file);
    assert.deepEqual([await hear(file), saves.length], [{ id: 5 }, 3]);
  });

  for (const [what, save, at, bytes] of [["for another save", 2, 0, part], ["that is not the next one", 1, part, 1], ["with a byte too many", 1, 0, part + 1], ["with a byte too few", 1, 0, part - 1]] as const) {
    it(`ends with a part ${what}`, async () => {
      await hear({ ...file, size: part + 1 });
      assert.deepEqual([await next(save, at, bytes), await next(1, 0, part)], [{ id: 2 }, { id: 3 }]);
      assert.deepEqual(saves.slice(1), ["stopped", "drop"]);
    });
  }

  it("takes nothing that is no base64", async () => {
    await hear({ ...file, size: 3 });
    assert.deepEqual([await hear({ op: "part", save: 1, at: 0, data: "!!!!" }), saves.length], [{ id: 2 }, 1]);
  });

  it("ends with a last part that is longer than what the person agreed to", async () => {
    await hear({ ...file, size: part + 1 });
    await next(1, 0, part);
    assert.deepEqual([await next(1, part, 2), saves.slice(1)], [{ id: 3 }, [`${part}`, "stopped", "drop"]]);
  });

  it("ends if a part does not come for 20 seconds, but not while the person chooses a place", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    await hear({ ...file, size: part + 1 });
    mock.timers.tick(19_999);
    await next(1, 0, part);
    mock.timers.tick(19_999);
    assert.ok(!saves.includes("drop"));
    mock.timers.tick(1);
    assert.deepEqual([saves.at(-1), await next(1, part, 1)], ["drop", { id: 3 }]);
    await hear(file);
    mock.timers.tick(20_000);
    assert.deepEqual(saves.slice(-2), ["stopped", "drop"]);
    keep = () => new Promise(() => {});
    await hear(file);
    await next(5, 0, 9);
    mock.timers.tick(60_000);
    // Nor does the system get it twice.
    assert.deepEqual([await next(5, 9, 0), saves.slice(-2)], [{ id: 7 }, ["9", "keep"]]);
  });

  it("ends when the page gives up or is gone, until the system has it", async () => {
    let agree = (_place?: Saving) => {};
    const given = await givePlace();
    givePlace = () => new Promise(done => { agree = done; });
    await hear(file);
    await hear({ op: "stop", call: 1 });
    assert.equal(saves.at(-1), "stopped");
    agree(given);
    await soon();
    assert.equal(saves.at(-1), "drop");
    givePlace = async () => given;
    let chosen = (_kept: boolean) => {};
    keep = () => new Promise(done => { chosen = done; });
    await hear(file);
    await next(3, 0, 9);
    await hear({ op: "stop", call: 3 });
    assert.deepEqual([saves.at(-1), await hear(file)], ["keep", { id: 6 }]);
    chosen(true);
    await soon();
    await hear(file);
    const before = told.length;
    bridge.close();
    await soon();
    assert.deepEqual([saves.slice(-2), told.length], [["stopped", "drop"], before]);
    // Also in the middle of the question.
    open();
    givePlace = () => new Promise(done => { agree = done; });
    await hear(file);
    bridge.close();
    agree();
    await soon();
    assert.equal(told.length, before);
  });
});

describe("a file of the folder that the page offers", () => {
  it("goes to the app by its path alone, and neither the server nor the page hears of it", async () => {
    await say({ op: "file", path: "data/a b.csv" });
    assert.deepEqual([offers, told, count()], [["data/a b.csv"], [], 0]);
    for (const path of ["a".repeat(2049), 1, undefined]) await say({ op: "file", path });
    for (const more of [{ slug: "other" }, { version: "v2" }, { url: "https://evil.test/" }]) await say({ op: "file", path: "a.csv", ...more });
    bridge.close();
    await say({ op: "file", path: "a.csv" });
    assert.deepEqual([offers.length, count()], [1, 0]);
  });
});

describe("a new version that the page publishes", () => {
  const publish = { op: "publish", body: "<h1>Mine</h1>" };

  it("tells the page what the server says, and the app that there may be another version, whatever that was", async () => {
    const said: [Response, object][] = [
      [Response.json({ versionId: "v2" }), { status: 200, body: '{"versionId":"v2"}' }],
      [Response.json({ code: "conflict", error: "Changed" }, { status: 409 }), { status: 409, body: '{"code":"conflict","error":"Changed"}' }],
      [Response.json({ code: "not_writer" }, { status: 404 }), { status: 404, body: '{"code":"not_writer"}' }],
    ];
    for (const [reply, heard] of said) {
      answer = async () => reply;
      await say(publish);
      assert.deepEqual(told.at(-1), { id: last, headers: {}, ...heard });
    }
    answer = async () => { throw new RequestError({ ok: false, reason: "offline" }, true); };
    await say(publish);
    assert.deepEqual([told.at(-1), publishes], [{ id: last }, 4]);
    await say({ op: "discover" });
    assert.equal(publishes, 4);
  });

  it("gives the page the server's own reason when that is busy", async () => {
    answer = async () => { throw new RequestError({ ok: false, reason: "busy", retryAfter: 9 }, true); };
    await say(publish);
    assert.deepEqual(told.at(-1), { id: last, status: 429, headers: { "retry-after": "9" }, body: '{"code":"resource_exhausted","error":"Too many requests; please try again later"}' });
  });

  it("is one at a time, and tells the app nothing once the page is gone", async () => {
    let done = () => {};
    answer = () => new Promise(resolve => { done = () => resolve(Response.json({ versionId: "v2" })); });
    await say(publish);
    await say(publish);
    assert.deepEqual([count(), told], [1, [{ id: 2, status: 429 }]]);
    done();
    await wait(5);
    await say(publish);
    assert.deepEqual([count(), publishes], [2, 1]);
    const publishing = done;
    await say({ op: "discover" });
    assert.equal(count(), 3);
    // The page's host waits no longer. The server may have it all the same.
    await say({ op: "stop", call: last - 1 });
    assert.equal(sent[1]!.init.signal!.aborted, true);
    publishing();
    await wait(5);
    assert.equal(publishes, 2);
    await say(publish);
    bridge.close();
    done();
    await wait(5);
    assert.deepEqual([count(), publishes], [4, 2]);
  });
});

describe("the operations", () => {
  const at = `${baseUrl}/api/v1/artifacts/a%20trip%2F..`, json = { accept: "application/json" }, body = { ...json, "content-type": "application/json" };
  const batch = { action: "batch", writes: [set, { action: "delete", path: "votes/old", if_version: 1 }] };
  const operations: [object, string, string, object, object?][] = [
    [{ op: "discover" }, "GET", "/data", json],
    [{ op: "freshness" }, "GET", "/data/freshness", json],
    [{ op: "events" }, "GET", "/events", { accept: "text/event-stream" }],
    ...[{ action: "get", path: "votes/me" }, { action: "list", path: "votes" }, { action: "query", path: "votes", where: [], limit: 5 }]
      .map((read): [object, string, string, object, object] => [{ op: "read", body: read }, "POST", "/data/read", body, read]),
    ...["permissions", "roles", "metadata", "me"].map(action => ({ action })).concat({ action: "connector_status" } as never, { action: "connector_run", name: "mail" } as never, { action: "can", operation: "read", path: "votes" } as never, { action: "profiles", ids: ["u1"] } as never, { action: "search", query: "Zoë" } as never)
      .map((asked): [object, string, string, object, object] => [{ op: "runtime", body: asked }, "POST", "/data/runtime", body, asked]),
    ...["<h1>Mine</h1>", [{ path: "more.html", content: "", ifMatch: binding }]].map((asked): [object, string, string, object, object] => [{ op: "publish", body: asked }, "POST", "/data/runtime/publish", body, asked as object]),
    [{ op: "write", body: batch, binding, key: "page:cast" }, "POST", "/data/write", { ...body, "x-artifact-data-page-write": binding, "idempotency-key": "page:cast" }, batch],
    [{ op: "write", body: set, binding, key }, "POST", "/data/write", { ...body, "x-artifact-data-page-write": binding, "idempotency-key": key }, set],
  ];
  for (const [message, method, path, headers, asked] of operations) {
    it(`sends ${JSON.stringify(message)} to the artifact and version that were opened`, async () => {
      await say(message);
      assert.deepEqual(sent.map(({ address, init: { signal, body, ...init } }) => ({ address, ...init, body: body && JSON.parse(String(body)) })),
        [{ address: `${at}${path}?version_id=v%201`, method, headers, body: asked }]);
    });
  }

  it("answers with the status, the text and only the headers that the page's host reads", async () => {
    answer = async () => new Response('{"document":"Zoë"}', { status: 403, headers: { "x-artifact-data-page-write": binding, "x-artifact-runtime-db-disabled": "1", "retry-after": "7", "set-cookie": "reslope_session=secret", "reslope-account": "person", etag: "x" } });
    await say({ op: "read", body: { action: "get", path: "votes/me" } });
    assert.deepEqual(told, [{ id: 1, status: 403, headers: { "x-artifact-data-page-write": binding, "x-artifact-runtime-db-disabled": "1", "retry-after": "7" }, body: '{"document":"Zoë"}' }]);
  });

  it("passes on why a connector did not run", async () => {
    answer = async () => Response.json({ code: "budget_paused" }, { status: 409 });
    await say({ op: "runtime", body: { action: "connector_run", name: "mail" } });
    assert.deepEqual(told, [{ id: 1, status: 409, headers: {}, body: '{"code":"budget_paused"}' }]);
  });

  it("passes on the names of events and nothing that comes with them", async () => {
    const parts = ['event: hello\ndata: {"secret":1}\n\nevent: da', "ta\ndata: {}\n\nevent: version\ndata: {}\n\n: note\n\n", "event: policy\n\n"];
    answer = async () => new Response(new ReadableStream({ start(stream) { for (const part of parts) stream.enqueue(new TextEncoder().encode(part)); stream.close(); } }), { headers: { "content-type": "text/event-stream; charset=utf-8" } });
    await say({ op: "events" });
    await wait(5);
    assert.deepEqual(told, [{ id: 1, status: 200, headers: {}, events: true }, { id: 1, event: "hello" }, { id: 1, event: "data" }, { id: 1, event: "policy" }, { id: 1, end: true }]);
  });

  it("says as the server would that it is busy or has signed the person out, and that nothing came for the rest", async () => {
    for (const [failure, said] of [
      [{ ok: false, reason: "busy", retryAfter: 9 }, { status: 429, headers: { "retry-after": "9" }, body: '{"code":"rate_limited"}' }], [{ ok: false, reason: "signed-out" }, { status: 401 }], [{ ok: false, reason: "offline" }, {}],
    ] as const) {
      answer = async () => { throw new RequestError(failure); };
      await say({ op: "discover" });
      assert.deepEqual(told.at(-1), { id: last, ...said });
    }
    answer = async () => new Response(new Uint8Array(8 * 1024 * 1024 + 1));
    await say({ op: "discover" });
    await wait(20);
    assert.deepEqual(told.at(-1), { id: last });
  });
});

describe("a message that is refused", () => {
  const get = { op: "read", body: { action: "get", path: "votes/me" } }, write = { op: "write", body: set, binding, key };
  const refused: Record<string, object> = {
    "another artifact": { ...get, slug: "other" }, "another version": { ...get, version: "v2" }, "another server": { ...get, baseUrl: "https://evil.test" }, "an address": { ...get, url: `${baseUrl}/api/v1/me` },
    "an account": { ...get, account: "somebody" }, "a header": { ...get, headers: { cookie: "x" } }, "a method": { ...get, method: "DELETE" }, "an argument that it does not take": { op: "discover", body: {} },
    "another operation": { op: "restore", body: "v1" }, "a new version without a page": { op: "publish" }, "a new version of no files": { op: "publish", body: [] }, "a new version with other rights": { op: "publish", body: [{ path: "a.html", content: "", capabilities: { db: {} } }] }, "a path as operation": { op: "/data/restore" }, "a name that every object has": { op: "constructor" },
    "a connector with something else": { op: "runtime", body: { action: "connector_run", name: "mail", key: "x" } }, "a connector without a name": { op: "runtime", body: { action: "connector_run" } }, "a connector's key": { op: "runtime", body: { action: "connector_key", name: "mail" } },
    "something else in the body": { op: "read", body: { ...get.body, slug: "other" } }, "another level": { op: "read", body: { ...get.body, as_level: "owner" } }, "people as data": { op: "read", body: { action: "profiles" } },
    "a body that is text": { op: "read", body: JSON.stringify(get.body) }, "a batch with a level": { ...write, body: { action: "batch", writes: [{ ...set, as_level: "owner" }] } },
    "a comment's text": { op: "compose", file: "index.html", body: "Mine" }, "a comment on no file": { op: "compose" }, "a comment on a file outside": { op: "compose", file: "../other/index.html" },
    "a place in another file": { op: "compose", file: "index.html", target: { ...place, filePath: "other.html" } }, "a place of another kind": { op: "compose", file: "index.html", target: { ...place, kind: "document" } }, "a quote without an end": { op: "compose", file: "index.html", target: { ...place, quote: { exact: "a".repeat(2001) } } },
    ...Object.fromEntries(["../votes.csv", "a/votes.csv", "a\\votes.csv", ".votes.csv", "votes\n.csv", "votes\u202evsc.exe.csv", "votes", "votes.exe", "vote\u0301s.csv", " votes.csv", "con.txt", ""].map(name => [`a file with the name ${JSON.stringify(name)}`, { ...file, name }])),
    "a file that is too large": { ...file, size: 10 * 1024 * 1024 + 1 }, "a file of less than nothing": { ...file, size: -1 }, "a file with its place": { ...file, folder: "Downloads" }, "part of a file that is not base64": { op: "part", save: 1, at: 0, data: "%%%%" },
    "a write without its binding": { ...write, binding: undefined }, "a binding of another form": { ...write, binding: `${binding}\r\ncookie: x` }, "a key of another form": { ...write, key: "a key" },
  };
  for (const [what, message] of Object.entries(refused)) {
    it(`asks for ${what}`, async () => {
      await say(message);
      assert.deepEqual([count(), told, composes, saves], [0, [{ id: 1 }], [], []]);
      await say(get);
      assert.equal(count(), 1);
    });
  }

  it("has no one-time value, a wrong one, or a number that was used", async () => {
    for (const wrong of [{ nonce: undefined }, { nonce: "" }, { nonce: "one-time valuf" }, { nonce: [nonce] }]) await say({ ...get, ...wrong });
    for (const text of ["", "null", "1", "[]", "{", JSON.stringify(nonce)]) bridge.hear(text);
    assert.deepEqual([count(), told], [0, []]);
    await say({ ...get, id: 10 });
    for (const id of [10, 9, 0, -1, 10.5, "11", null, 2 ** 60]) await say({ ...get, id });
    assert.equal(count(), 1);
  });

  it("is too long, but never because of a document of the largest size", async () => {
    const write = (length: number) => ({ op: "write", body: { ...set, data: { text: "a".repeat(length) } }, binding, key });
    await say(write(256 * 1024 - 20));
    assert.equal(count(), 1);
    await say(write(270 * 1024));
    assert.equal(count(), 1);
    const batch = (size: number) => ({ op: "write", body: { action: "batch", writes: Array(size).fill(write(200 * 1024).body) }, binding, key });
    await say(batch(5));
    assert.equal(count(), 2);
    await say(batch(6));
    assert.equal(count(), 2);
  });

  it("is too long for a new version, which may be as long as a file", async () => {
    await say({ op: "publish", body: "a".repeat(10 * 1024 * 1024) });
    assert.equal(count(), 1);
    await say({ op: "publish", body: "a".repeat(10 * 1024 * 1024 + 9 * 1024) });
    assert.equal(count(), 1);
  });

  it("comes while as many are under way as the page's host can have", async () => {
    answer = () => new Promise(() => {});
    for (let each = 0; each < 1000; each++) bridge.hear(JSON.stringify({ nonce, id: ++last, ...get }));
    assert.equal(count(), 130);
    assert.equal(told.length, 870);
    assert.ok(told.every(message => "status" in message && message.status === 429));
    await say({ op: "stop", call: 1 });
    await say(get);
    assert.equal(count(), 131);
  });
});

describe("a link", () => {
  it("goes to the app if it is one of the web", async () => {
    await say({ op: "link", address: "https://news.example.test/a?b#c" });
    await say({ op: "link", address: `${baseUrl}/s/other` });
    assert.deepEqual(links, ["https://news.example.test/a?b#c", `${baseUrl}/s/other`]);
  });

  it("goes nowhere if it misleads, belongs to another app or holds a key", async () => {
    for (const address of ["https://team.example.test@evil.test/", "javascript:alert(1)", "tel:112", "intent://x", "dev.reslope.app:/signed-in", "file:///etc/hosts", "/s/other", "", null, 5, `https://a.test/${"a".repeat(2048)}`,
      `${baseUrl}/api/preview/other~v3.key/`, "https://team.example.test./reslope/api/%70review/x/"]) await say({ op: "link", address });
    assert.deepEqual(links, []);
  });
});

describe("the page", () => {
  it("gets the artifact's address, the one-time value and the binding from the app, not in its text", () => {
    bridge.start();
    assert.deepEqual(told, [{ start: { nonce, address: address.url, binding: address.binding, part: 192 * 1024 } }]);
    const page = pageAround(baseUrl);
    for (const secret of [nonce, address.url, "trip~"]) assert.ok(!page.includes(secret));
  });

  it("can show previews of its server and nothing else, whatever that is called", () => {
    const policy = (server: string) => pageAround(server).match(/(frame-src [^"]*?) ([^"]*)(?=; base-uri)/)![1];
    assert.equal(policy(baseUrl), `frame-src ${baseUrl}/api/preview/`);
    assert.equal(policy("http://10.0.4.12:3000"), "frame-src http://10.0.4.12:3000/api/preview/");
    assert.equal(policy("https://a.test/x;script-src *,'y'"), "frame-src https://a.test/x%3bscript-src%20%2a%2c%27y%27/api/preview/");
    assert.match(pageAround(baseUrl), /content="default-src 'none'; script-src 'sha256-[^']+'; style-src 'sha256-[^']+'; frame-src/);
    assert.match(pageAround(baseUrl), /<iframe sandbox="allow-scripts allow-forms allow-modals">/);
  });

  it("does not refuse what opens another app, which nothing loads in the frame and its sandbox stops", () => {
    const schemes = pageAround(baseUrl).match(/frame-src \S+ ([^;]*);/)![1]!.split(" ");
    assert.ok(schemes.includes("tel:"));
    // None of these can bring a page.
    for (const each of schemes) assert.match(each, /^(tel|sms|mailto|geo|intent|market):$/);
  });

  it("goes on under a new address of the same version only", () => {
    const url = `${baseUrl}/api/preview/trip~v3.new/`;
    assert.equal(bridge.renew({ ...address, url, versionId: "v2" }), false);
    assert.equal(bridge.renew({ ...address, url, binding: "other" }), false);
    assert.deepEqual(told, []);
    assert.equal(bridge.renew({ ...address, url }), true);
    assert.deepEqual(told, [{ renew: url }]);
  });

  it("is late if nothing of the artifact has come in 20 seconds", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    bridge.start();
    mock.timers.tick(19_999);
    assert.equal(lates, 0);
    mock.timers.tick(1);
    assert.deepEqual([shows, lates], [0, 1]);
    open();
    bridge.start();
    bridge.hear(JSON.stringify({ nonce, id: 1, op: "shown" }));
    mock.timers.tick(30_000);
    assert.deepEqual([shows, lates], [1, 1]);
  });

  it("is late as soon as the page says that nothing of the artifact came, once and not after the artifact", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    const hear = (id: number, op: string) => bridge.hear(JSON.stringify({ nonce, id, op, ...op === "empty" && { left: id === 2 } }));
    bridge.start();
    for (const [id, op] of ["empty", "shown"].entries()) hear(id + 1, op);
    mock.timers.tick(30_000);
    assert.deepEqual([shows, lates], [0, 1]);
    open();
    bridge.start();
    for (const [id, op] of ["shown", "empty", "empty", "shown"].entries()) hear(id + 1, op);
    mock.timers.tick(30_000);
    // Later it is no word about whether the artifact came.
    assert.deepEqual([shows, lates, empty], [1, 1, [true, false]]);
  });

  it("starts once, and is not late after its end", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    bridge.start();
    bridge.start();
    assert.equal(told.length, 1);
    bridge.close();
    bridge.start();
    mock.timers.tick(30_000);
    assert.deepEqual([lates, told.length], [0, 1]);
    open();
    bridge.close();
    bridge.start();
    mock.timers.tick(30_000);
    assert.deepEqual([lates, told.length], [0, 1]);
  });

  it("hears that the events broke off", async () => {
    answer = async () => new Response(new ReadableStream({ async start(stream) { stream.enqueue(new TextEncoder().encode("event: hello\n\n")); await wait(5); stream.error(new TypeError("cut")); } }), { headers: { "content-type": "text/event-stream" } });
    await say({ op: "events" });
    await wait(20);
    assert.deepEqual(told, [{ id: 1, status: 200, headers: {}, events: true }, { id: 1, event: "hello" }, { id: 1 }]);
  });

  it("hears nothing once it is closed, and all that was under way ends", async () => {
    const answers: (() => void)[] = [];
    answer = () => new Promise(done => { answers.push(() => done(Response.json({}))); });
    bridge.start();
    await say({ op: "discover" });
    await say({ op: "read", body: { action: "get", path: "votes/me" } });
    told = [];
    await say({ op: "stop", call: 1 });
    assert.deepEqual(sent.map(({ init }) => init.signal!.aborted), [true, false]);
    bridge.close();
    assert.equal(sent[1]!.init.signal!.aborted, true);
    for (const done of answers) done();
    await say({ op: "discover" });
    await say({ op: "shown" });
    await say({ op: "link", address: "https://news.example.test/" });
    assert.equal(bridge.renew(address), false);
    assert.deepEqual([count(), told, links, shows], [2, [], [], 0]);
  });

  it("is the one that its source makes", async () => {
    assert.ok(await build() === await readFile(built, "utf8"), 'Run "bun run frame" in apps/mobile and commit src/artifact-page.ts');
  });
});
