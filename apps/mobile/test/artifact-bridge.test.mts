import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { RequestError } from "@reslope/connections/requests";
import { build, built } from "../scripts/frame.mjs";
import { openBridge, pageAround, type ToPage } from "../src/artifact-bridge.ts";

const baseUrl = "https://team.example.test/reslope", nonce = "one-time value", binding = "b".repeat(64), key = "a".repeat(32);
const address = { url: `${baseUrl}/api/preview/trip~v3.key/`, versionId: "v 1", binding: "reader" };
const set = { action: "set", path: "votes/me", data: { yes: true } };
const place = { kind: "html", schemaVersion: 1, selector: "h1", quote: { exact: "Votes" }, viewport: { width: 390, height: 700 } };
const wait = (time = 0) => new Promise(done => setTimeout(done, time));

let sent: { address: string; init: RequestInit }[], told: ToPage[], links: string[], shows: number, lates: number, empty: boolean[], last: number, composes: unknown[][], opens: boolean;
let answer: (init: RequestInit) => Promise<Response>, bridge: ReturnType<typeof openBridge>;
const say = (message: object) => { bridge.hear(JSON.stringify({ nonce, id: ++last, ...message })); return wait(); };
const count = () => sent.length;

const open = () => {
  last = 0;
  bridge = openBridge({
    baseUrl, slug: "a trip/..", address, nonce, onLink: link => { links.push(link); }, onCompose: (...place) => { composes.push(place); return opens; }, onShow: () => { shows++; }, onLate: () => { lates++; }, onEmpty: left => { empty.push(left); },
    send: async (to, init = {}) => { sent.push({ address: String(to), init }); return answer(init); },
    run: script => { new Function("artifactPage", script)((message: ToPage) => { told.push(message); }); },
  });
};
beforeEach(() => {
  sent = []; told = []; links = []; empty = []; composes = []; opens = true; shows = lates = 0;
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

describe("the operations", () => {
  const at = `${baseUrl}/api/v1/artifacts/a%20trip%2F..`, json = { accept: "application/json" }, body = { ...json, "content-type": "application/json" };
  const operations: [object, string, string, object, object?][] = [
    [{ op: "discover" }, "GET", "/data", json],
    [{ op: "freshness" }, "GET", "/data/freshness", json],
    [{ op: "events" }, "GET", "/events", { accept: "text/event-stream" }],
    ...[{ action: "get", path: "votes/me" }, { action: "list", path: "votes" }, { action: "query", path: "votes", where: [], limit: 5 }]
      .map((read): [object, string, string, object, object] => [{ op: "read", body: read }, "POST", "/data/read", body, read]),
    ...["permissions", "roles", "metadata", "me"].map(action => ({ action })).concat({ action: "connector_status" } as never, { action: "connector_run", name: "mail" } as never, { action: "can", operation: "read", path: "votes" } as never, { action: "profiles", ids: ["u1"] } as never, { action: "search", query: "Zoë" } as never)
      .map((asked): [object, string, string, object, object] => [{ op: "runtime", body: asked }, "POST", "/data/runtime", body, asked]),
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
    "another operation": { op: "publish", body: "<h1>Mine</h1>" }, "a path as operation": { op: "/data/restore" }, "a name that every object has": { op: "constructor" },
    "a connector with something else": { op: "runtime", body: { action: "connector_run", name: "mail", key: "x" } }, "a connector without a name": { op: "runtime", body: { action: "connector_run" } }, "a connector's key": { op: "runtime", body: { action: "connector_key", name: "mail" } },
    "something else in the body": { op: "read", body: { ...get.body, slug: "other" } }, "another level": { op: "read", body: { ...get.body, as_level: "owner" } }, "people as data": { op: "read", body: { action: "profiles" } },
    "a body that is text": { op: "read", body: JSON.stringify(get.body) }, "several writes": { ...write, body: { action: "batch", writes: [set] } },
    "a comment's text": { op: "compose", file: "index.html", body: "Mine" }, "a comment on no file": { op: "compose" }, "a comment on a file outside": { op: "compose", file: "../other/index.html" },
    "a place in another file": { op: "compose", file: "index.html", target: { ...place, filePath: "other.html" } }, "a place of another kind": { op: "compose", file: "index.html", target: { ...place, kind: "document" } }, "a quote without an end": { op: "compose", file: "index.html", target: { ...place, quote: { exact: "a".repeat(2001) } } },
    "a write without its binding": { ...write, binding: undefined }, "a binding of another form": { ...write, binding: `${binding}\r\ncookie: x` }, "a key of another form": { ...write, key: "a key" },
  };
  for (const [what, message] of Object.entries(refused)) {
    it(`asks for ${what}`, async () => {
      await say(message);
      assert.deepEqual([count(), told, composes], [0, [{ id: 1 }], []]);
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
    assert.deepEqual(told, [{ start: { nonce, address: address.url, binding: address.binding } }]);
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
