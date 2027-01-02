import { drainAfterResponseWork } from "@/lib/deferred-work";
import { dataRuntimeBootstrap } from "@/lib/artifact-data-runtime";
import { createContext, runInContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dataPageWriteRequest } from "@reslope/contracts/artifact-data-http";
import { validateCapabilityDeclaration } from "@reslope/contracts/capabilities";
import { createDataPolicy } from "@/lib/data/policy";
import { PREVIEW_SANDBOX_CSP, servePreviewFile } from "@/lib/preview";
import { getSkillMarkdown } from "@/lib/publish-skill";
import { createSite, replaceSiteContent } from "@/lib/sites";

const origin = "https://example.test";
type Rpc = { jsonrpc: "2.0"; id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: object };
type Envelope = { protocol: string; schemaVersion: number; channelId: string; rpc: Rpc };
type Snapshot = {
  id: string;
  exists: boolean;
  metadata: { version?: number; hasPendingWrites: boolean };
  data(): { score: number } | undefined;
};
type QuerySnapshot = {
  docs: Snapshot[];
  size: number;
  empty: boolean;
  docChanges(): { type: string; doc: Snapshot; oldIndex: number; newIndex: number }[];
};
type Read<T> = {
  get(): Promise<T>;
  onSnapshot(next: (value: T) => void, fail?: (error: Error) => void): () => void;
};
type Query = Read<QuerySnapshot> & {
  where(field: string, op: string, value: unknown): Query;
  orderBy(field: string, direction?: string): Query;
  limit(value: number): Query;
};
type Db = {
  batch(writes?: unknown[]): Promise<void>;
  doc(path: unknown): Read<Snapshot> & Record<"set" | "update" | "delete" | "acquire", () => Promise<never>>;
  collection(path: unknown): Query & { add(): Promise<never> };
};
type FixtureWindow = {
  reslope: { label: string; use(name: string): Promise<Db | null> };
  claude?: { use(name: string): Promise<Db | null> };
};

const binding = "b064e5c8-3efa-4ec8-811e-56b899bcffc2";

async function fixture({ declared = true, historical = false, bound = true } = {}) {
  const { site, version } = await createSite({
    mode: "paste",
    html: "<title>Database fixture</title><p>Artifact</p>",
    capabilities: declared ? { db: {} } : {},
  });
  if (historical) await replaceSiteContent(site.slug, { mode: "paste", html: "<p>New policy</p>", capabilities: {} }, { actor: { kind: "anon", userId: null, anonId: "fixture" }, method: "api", ip: null, userAgent: null });
  const preview = await servePreviewFile(site.slug, undefined,
    { versionId: historical ? version.id : undefined, reader: origin, readerBinding: bound ? binding : undefined });
  expect(preview.status).toBe(200);
  expect(preview.headers["content-security-policy"]).toBe(PREVIEW_SANDBOX_CSP);
  const html = String(preview.body);
  expect(html).toMatch(/^<!doctype html><html>/);
  return html;
}

function load(html: string, topLevel = false, ready = true) {
  const sent: Envelope[] = [];
  const namespace = { label: "authored" };
  const claudeNamespace = { custom: true };
  class FakeMessageChannel {
    port1 = { onmessage: undefined as ((event: unknown) => void) | undefined, postMessage: send, close() {} };
    port2 = this.port1;
  }
  let port: FakeMessageChannel["port1"] | undefined;
  function send(envelope: Envelope) { sent.push(structuredClone(envelope)); }
  const parent = {
    postMessage(envelope: Envelope, targetOrigin: string, ports?: FakeMessageChannel["port1"][]) {
      expect(targetOrigin).toBe(origin);
      if (ports) [port] = ports;
      send(envelope);
    },
  };
  const listeners = new Map<string, (event: unknown) => void>();
  const window = {
    parent, crypto: globalThis.crypto, reslope: namespace, claude: claudeNamespace,
    addEventListener(type: string, fn: (event: unknown) => void) { listeners.set(type, fn); },
    removeEventListener(type: string) { listeners.delete(type); },
  } as unknown as FixtureWindow;
  if (topLevel) Object.assign(window, { parent: window });
  const script = Array.from(html.matchAll(/<script data-artifact-bootstrap>([\s\S]*?)<\/script>/g))
    .find(([, code]) => code.includes("reslope"));
  expect(script).toBeDefined();
  const context = createContext({
    window, TextEncoder, setTimeout, clearTimeout, queueMicrotask, MessageChannel: FakeMessageChannel,
  });
  const evaluate = (source: string) => runInContext(source, context);
  const originalKeys = Object.keys(window);
  const cloneIntoFrame = evaluate(script![1] + "\nJSON.parse") as (json: string) => unknown;
  expect(Object.keys(window)).toEqual(originalKeys);

  function announce(options: Record<string, unknown> = {}) {
    listeners.get("message")?.({ isTrusted: true, origin, source: parent, data: "artifact-data-reader-ready", ...options });
  }
  if (ready) announce();

  function deliver(envelope: Envelope, rpc: Omit<Rpc, "jsonrpc">, options: Record<string, unknown> = {}) {
    port?.onmessage?.({
      isTrusted: true,
      data: cloneIntoFrame(JSON.stringify({ ...envelope, rpc: { jsonrpc: "2.0", ...rpc } })),
      ...options,
    });
  }
  const reply = (envelope: Envelope, result: unknown, options?: Record<string, unknown>) =>
    deliver(envelope, { id: envelope.rpc.id, result }, options);
  const update = (request: Envelope, result: unknown) => deliver(request, {
    method: "db.snapshot", params: { subscriptionId: request.rpc.id, result },
  });
  return { window, namespace, claudeNamespace, sent, announce, deliver, reply, update, evaluate, hide: () => listeners.get("pagehide")?.({}) };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  await drainAfterResponseWork();
});

it("runs the publishing reference's page recipes through the SDK and the declared data rules", async () => {
  const recipes = getSkillMarkdown().split("#### Recipes for page writes")[1];
  const json = recipes.match(/```json\n([\s\S]+?)\n```/)![1];
  const code = recipes.match(/```js\n([\s\S]+?)\n```/)![1];
  const served = validateCapabilityDeclaration(JSON.parse(json)).declaration;
  expect(served.user).toEqual({});
  const viewerId = "u_0123456789abcdefghijkl";
  const policy = (level: "view" | "interact" | "admin") =>
    createDataPolicy({ served, current: served, viewer: { level, viewerId: level === "view" ? null : viewerId } });
  const frame = load(await fixture());
  frame.evaluate(`const output = {}; const document = { getElementById: () => output };\n${code}`);

  for (const path of ["reviews/generated", `votes/${viewerId}`, "settings/display"]) {
    expect(policy("view").canRead(path)).toBe(true);
    expect(policy("view").canWrite(path)).toBe(false);
  }
  expect(policy("interact").canWrite("votes/SomeoneElse")).toBe(false);
  expect(policy("admin").canWrite("votes/SomeoneElse")).toBe(false);
  expect(policy("interact").canWrite("settings/display")).toBe(false);

  async function invoke(source: string, level: "interact" | "admin", expected: unknown) {
    const pending = frame.evaluate(source);
    const nextRequest = async () => {
      await vi.waitFor(() => expect(frame.sent.length).toBeGreaterThan(0));
      return frame.sent.shift()!;
    };
    let request = await nextRequest();
    if (request.rpc.params?.name === "db") {
      frame.reply(request, { write: true });
      request = await nextRequest();
    }
    expect(request.rpc).toMatchObject({ method: "runtime.use", params: { name: "user" } });
    frame.reply(request, true);
    request = await nextRequest();
    if (request.rpc.params?.action === "me") {
      frame.reply(request, { id: viewerId, name: "Display Name" });
      request = await nextRequest();
    }
    expect(request.rpc).toMatchObject({ method: "runtime.call", params: { action: "can", operation: "write" } });
    frame.reply(request, policy(level).canWrite(String(request.rpc.params?.path)));
    const write = await nextRequest();
    expect(write.rpc.method).toBe("db.write");
    const operation = dataPageWriteRequest.parse(write.rpc.params);
    expect(operation).toEqual(expected);
    expect(operation.action !== "batch" && policy(level).canWrite(operation.path)).toBe(true);
    frame.reply(write, {});
    await pending;
    expect(frame.evaluate("output.textContent")).toBe("Saved.");
  }

  await invoke("addReview(5)", "interact", { action: "set", path: expect.stringMatching(/^reviews\/[a-f0-9]{32}$/), data: { rating: 5 } });
  await invoke('saveVote("yes")', "interact", { action: "set", path: `votes/${viewerId}`, data: { choice: "yes" } });
  await invoke("setShowTotals(true)", "admin", { action: "update", path: "settings/display", data: { showTotals: true } });
});

describe("artifact runtime database discovery", () => {
  it.each([{ declared: false }, { bound: false }])("keeps the fallback for %o", async options => {
    const { window, namespace, sent } = load(await fixture(options));
    expect(window.reslope).toBe(namespace);
    expect(window.claude?.use).toBe(window.reslope.use);
    expect(window.claude).toHaveProperty("custom", true);
    expect(await window.reslope.use("db")).toBeNull();
    expect(sent).toEqual([]);
  });

  it("checks the live host policy for a served declaration on a historical view", async () => {
    const frame = load(await fixture({ historical: true }));
    const pending = frame.window.reslope.use("db");
    frame.reply(frame.sent[0], null);
    expect(await pending).toBeNull();
    const afterRestoringPolicy = frame.window.reslope.use("db");
    frame.reply(frame.sent[1], true);
    expect(await afterRestoringPolicy).not.toBeNull();
  });

  it("queries permission states without db and omits unavailable names from maps", async () => {
    const frame = load(await fixture({ declared: false }));
    type Permissions = {
      state(names?: string | string[]): Promise<unknown>;
      request(names?: string | string[]): Promise<unknown>;
      manage(): Promise<unknown>;
    };
    const use = frame.window.reslope.use("permissions");
    frame.reply(frame.sent[0], true);
    const permissions = await use as unknown as Permissions;
    expect(Object.isFrozen(permissions)).toBe(true);

    const grant = { user: "granted", permissions: "granted" };
    const map = permissions.state();
    expect(frame.sent[1].rpc).toMatchObject({ method: "runtime.call", params: { action: "permissions" } });
    frame.reply(frame.sent[1], grant);
    expect(await map).toEqual(grant);
    const requested = permissions.request(["db", "user", "room"]);
    frame.reply(frame.sent[2], grant);
    expect(await requested).toEqual({ user: "granted" });
    const revoked = permissions.state("user");
    frame.deliver(frame.sent[3], { method: "runtime.invalidate" });
    expect(await revoked).toBe("unavailable");
    expect(await permissions.request()).toEqual({});
    await expect(permissions.manage()).rejects.toMatchObject({ code: "unavailable" });
  });

  it.each([false, true])("keeps only the publication receipt after retirement (pagehide: %s)", async hide => {
    const frame = load(await fixture());
    const db = await grant(frame);
    const use = frame.window.reslope.use("self");
    frame.reply(frame.sent.at(-1)!, true);
    const artifact = await use as unknown as {
      publish(html: string): Promise<{ versionId: string }>;
      metadata(): Promise<{ title: string }>;
    };
    const doc = db.doc("scores/a");
    const fail = vi.fn();
    doc.onSnapshot(vi.fn(), fail);
    frame.reply(frame.sent.at(-1)!, null);
    const pendingRead = doc.get().catch(error => error.code);
    const publishing = artifact.publish("<p>Updated</p>").catch(error => error.code);
    const publication = frame.sent.at(-1)!;
    const pendingMetadata = artifact.metadata().catch(error => error.code);
    const queuedPublish = artifact.publish("<p>Too late</p>").catch(error => error.code);

    frame.deliver(publication, { method: "runtime.retire", params: { publicationIds: [publication.rpc.id!] } });
    const count = frame.sent.length;
    expect(await pendingRead).toBe("unavailable");
    expect(await pendingMetadata).toBe("unavailable");
    expect(await queuedPublish).toBe("unavailable");
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({ code: "unavailable" }));
    expect(await frame.window.reslope.use("self")).toBeNull();
    await expect(artifact.publish("<p>Too late again</p>")).rejects.toMatchObject({ code: "unavailable" });
    await expect(doc.get()).rejects.toMatchObject({ code: "unavailable" });
    expect(frame.sent).toHaveLength(count);

    if (hide) {
      frame.hide();
      expect(frame.sent.at(-1)?.rpc.method).toBe("runtime.close");
    }
    frame.reply(publication, { versionId: "ver_saved" });
    frame.deliver(publication, { method: "runtime.invalidate" });
    expect(await publishing).toEqual(hide ? "unavailable" : { versionId: "ver_saved" });
  });

  it("returns null when the host denies discovery or a raw preview has no parent", async () => {
    const html = await fixture();
    vi.useFakeTimers();
    const framed = load(html);
    const denied = framed.window.reslope.use("db");
    framed.reply(framed.sent[0], false);
    expect(await denied).toBeNull();
    expect(await framed.window.reslope.use("db")).toBeNull();
    expect(framed.sent).toHaveLength(1);

    const raw = load(html, true);
    expect(await raw.window.reslope.use("db")).toBeNull();
    expect(raw.sent).toEqual([]);
  });

  it("waits for the trusted parent and times the reply from when it sends discovery", async () => {
    const html = await fixture();
    vi.useFakeTimers();
    const frame = load(html, false, false);
    const first = frame.window.reslope.use("db");
    const second = frame.window.claude!.use("db");
    frame.announce({ origin: "https://another.test" });
    frame.announce({ source: {} });
    frame.announce({ isTrusted: false });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(frame.sent).toHaveLength(0);
    frame.announce();
    const [request] = frame.sent;
    expect(request).toMatchObject({
      protocol: "artifact-runtime", schemaVersion: 1, channelId: expect.stringMatching(/^[a-f0-9]{32}$/),
      rpc: { jsonrpc: "2.0", method: "runtime.use", params: { name: "db", readerBinding: binding } },
    });
    expect(frame.sent).toHaveLength(1);
    frame.reply(request, true, { isTrusted: false });
    frame.reply({ ...request, channelId: "stale" }, true);
    frame.reply({ ...request, schemaVersion: 2 }, true);
    frame.reply({ ...request, rpc: { ...request.rpc, id: -1 } }, true);
    let settled = false;
    void first.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(9999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    const retry = frame.window.reslope.use("db");
    frame.reply(request, true);
    expect(frame.sent[1].rpc.id).not.toBe(request.rpc.id);
    frame.reply(frame.sent[1], true);
    expect(await retry).not.toBeNull();
  });

  it("bounds the no-host wait and can retry when readiness arrives later", async () => {
    const html = await fixture();
    vi.useFakeTimers();
    const frame = load(html, false, false);
    const first = frame.window.reslope.use("db");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await first).toBeNull();
    frame.announce();
    expect(frame.sent).toHaveLength(0);
    await grant(frame);
  });

  it("coalesces each attempt and retries after a transient rejection on the same channel", async () => {
    const frame = load(await fixture());
    const first = frame.window.reslope.use("db");
    const second = frame.window.reslope.use("db");
    const [request] = frame.sent;
    expect(frame.sent).toHaveLength(1);
    frame.deliver(request, { id: request.rpc.id, error: { code: -32000, message: "Unavailable" } });
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    const retry = frame.window.reslope.use("db");
    expect(frame.sent[1].channelId).toBe(request.channelId);
    frame.reply(frame.sent[1], true);
    expect(await retry).not.toBeNull();
  });
});

async function grant(frame: ReturnType<typeof load>) {
  const pending = frame.window.reslope.use("db");
  frame.reply(frame.sent[0], true);
  const db = await pending;
  expect(db).not.toBeNull();
  return db!;
}

const row = (id: string, version = 1, score = version) => ({
  path: `scores/${id}`, data: { score }, version, created_at: 1, updated_at: version,
});
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

describe("artifact runtime database reads", () => {
  it("freezes the capability, preserves the authored namespace and provides the compatibility alias", async () => {
    const frame = load(await fixture());
    expect(await frame.window.reslope.use("constructor")).toBeNull();
    expect(frame.sent).toHaveLength(0);
    const db = await grant(frame);
    expect(Object.isFrozen(db)).toBe(true);
    expect(frame.window.claude).toBe(frame.claudeNamespace);
    expect(frame.window.claude).toHaveProperty("custom", true);
    expect(frame.window.claude?.use).toBe(frame.window.reslope.use);
    expect(frame.window.reslope).toBe(frame.namespace);
    expect(frame.window.reslope.label).toBe("authored");
    expect(await frame.window.reslope.use("db")).toBe(db);
    const second = load(await fixture());
    await grant(second);
    expect(second.sent[0].channelId).not.toBe(frame.sent[0].channelId);
  });

  it("validates refs and composes immutable queries with shared validation", async () => {
    const frame = load(await fixture());
    const db = await grant(frame);
    for (const path of ["scores", "/scores/x", "scores/..", "scores/a%2Fb", "scores/a\\b", `scores/${"a".repeat(201)}`, 5]) {
      expect(() => db.doc(path)).toThrow(/Data path|document path/);
    }
    expect(() => db.collection("scores/one")).toThrow(/collection path/);
    const collection = db.collection("scores");
    expect(() => collection.where("score", "contains", 3)).toThrow("Unknown query operator");
    expect(() => collection.where("score", "in", Array(31).fill(0))).toThrow("Membership list");
    expect(() => collection.where("score", "==", NaN)).toThrow(/non-JSON/);
    expect(() => collection.where("score", "==", undefined)).toThrow(/non-JSON/);
    expect(() => collection.orderBy("score", "up")).toThrow(/asc or desc/);
    expect(() => collection.orderBy("score").orderBy("other")).toThrow(/one orderBy/);
    for (const limit of [0, 1001, 1.5, "2"]) expect(() => collection.limit(limit as number)).toThrow(/Query limit/);
    let query: Query = collection;
    for (let i = 0; i < 10; i++) query = query.where("score", "!=", i);
    expect(() => query.where("score", "==", 10)).toThrow(/at most 10/);

    const values = [1, 2];
    const filtered = collection.where("score.literal", "in", values).orderBy("score", "desc").limit(2);
    values.push(3);
    const listGet = collection.get();
    const filteredGet = filtered.get();
    expect(frame.sent.slice(1).map(x => x.rpc.params)).toEqual([
      { action: "list", path: "scores" },
      { action: "query", path: "scores", where: [{ field: "score.literal", op: "in", value: [1, 2] }],
        order_by: { field: "score", direction: "desc" }, limit: 2 },
    ]);
    frame.reply(frame.sent[1], { documents: [] });
    frame.reply(frame.sent[2], { documents: [row("~v2:@+1")] });
    expect(await listGet).toMatchObject({ docs: [], size: 0, empty: true });
    const snapshot = await filteredGet;
    expect(snapshot).toMatchObject({ size: 1, empty: false });
    expect(snapshot.docChanges()).toEqual([{ type: "added", doc: snapshot.docs[0], oldIndex: -1, newIndex: 0 }]);
  });

  it("models existing and missing documents and refuses write verbs without any messages", async () => {
    const frame = load(await fixture());
    const db = await grant(frame);
    const doc = db.doc("scores/one");
    const existing = doc.get();
    const missing = doc.get();
    frame.reply(frame.sent[2], null);
    frame.reply(frame.sent[1], row("one"));
    const existingSnap = await existing;
    expect(existingSnap).toMatchObject({ id: "one", exists: true, version: 1, metadata: { version: 1, hasPendingWrites: false } });
    expect(existingSnap.data()).toEqual({ score: 1 });
    expect(Object.isFrozen(existingSnap.data())).toBe(true);
    const missingSnap = await missing;
    expect(missingSnap).toMatchObject({ id: "one", exists: false, metadata: { hasPendingWrites: false } });
    expect(missingSnap.data()).toBeUndefined();
    expect(missingSnap).toHaveProperty("version", undefined);
    for (const verb of [doc.set, doc.update, doc.delete, doc.acquire, db.collection("scores").add, db.batch]) {
      await expect(verb()).rejects.toMatchObject({ code: "not_granted" });
    }
    expect(frame.sent).toHaveLength(3);
  });

  it("projects the entire batch at once and rolls it back on a version conflict", async () => {
    const frame = load(await fixture());
    const use = frame.evaluate('window.reslope.use("db").then(value => { window.db = value; })');
    frame.reply(frame.sent[0], { write: true });
    await use;
    const db = await frame.window.reslope.use("db");
    const next = vi.fn<(snapshot: QuerySnapshot) => void>();
    db!.collection("scores").onSnapshot(next);
    frame.reply(frame.sent.at(-1)!, { documents: [row("a", 3), row("b")] });
    await flush();
    const writes = [
      { action: "update", path: "scores/a", data: { score: 7 }, if_version: 3 },
      { action: "delete", path: "scores/b", if_version: 1 },
      { action: "set", path: "scores/c", data: { score: 9 } },
    ];
    const pending = frame.evaluate(`window.db.batch(${JSON.stringify(writes)}, {operationKey: "round-1"})`);
    await flush();
    const sent = frame.sent.at(-1)!;
    expect(sent.rpc).toMatchObject({ method: "db.write", params: { action: "batch", writes, operationKey: "round-1" } });
    expect(next).toHaveBeenCalledTimes(2);
    expect(next.mock.calls[1][0].docs.map(doc => [doc.id, doc.data()?.score, doc.metadata.hasPendingWrites]))
      .toEqual([["a", 7, true], ["c", 9, true]]);
    frame.deliver(sent, { id: sent.rpc.id, error: { code: -32000, message: "Conflict", data: { code: "conflict" } } });
    await expect(pending).rejects.toMatchObject({ code: "conflict" });
    expect(next.mock.calls.at(-1)![0].docs.map(doc => doc.id)).toEqual(["a", "b"]);
    const remove = frame.evaluate('window.db.doc("scores/a").delete({if_version: 3, operationKey: "remove-a"})');
    await flush();
    expect(frame.sent.at(-1)!.rpc.params).toEqual({ action: "delete", path: "scores/a", if_version: 3, operationKey: "remove-a" });
    frame.reply(frame.sent.at(-1)!, true);
    await remove;
  });

  it("rejects malformed page batches before sending or projecting them", async () => {
    const frame = load(await fixture());
    const use = frame.evaluate('window.reslope.use("db").then(value => { window.db = value; })');
    frame.reply(frame.sent[0], { write: true });
    await use;
    const remove = { action: "delete", path: "scores/a" };
    for (const writes of [[], Array(51).fill(remove), [remove, { ...remove, as_level: "admin" }],
      [{ ...remove, if_version: 0 }], [{ ...remove, action: "acquire" }], [{ ...remove, path: "one" }]]) {
      await expect(frame.evaluate(`window.db.batch(${JSON.stringify(writes)})`)).rejects.toMatchObject({ code: "invalid_argument" });
    }
    await expect(frame.evaluate('window.db.doc("scores/a").set({}, {operationKey: "a b"})')).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(frame.evaluate('window.db.batch(Array(5).fill({action:"set",path:"scores/a",data:{text:"x".repeat(240000)}}))'))
      .rejects.toMatchObject({ code: "quota_exceeded" });
    expect(frame.sent).toHaveLength(1);
  });

  it("diffs query updates, keeps unchanged rows stable, and unsubscribes only once", async () => {
    const frame = load(await fixture());
    const db = await grant(frame);
    const next = vi.fn<(snapshot: QuerySnapshot) => void>();
    const stop = db.collection("scores").onSnapshot(next);
    const subscription = frame.sent.at(-1)!;
    expect(subscription.rpc).toMatchObject({ method: "db.subscribe", params: { action: "list", path: "scores" } });
    frame.update(subscription, { documents: [] });
    frame.reply(subscription, { documents: [row("a"), row("b"), row("c")] });
    await flush();
    frame.update(subscription, { documents: [row("b"), row("d"), row("c", 2)] });
    await flush();
    frame.update(subscription, { documents: [row("b"), row("d"), row("c", 2)] });
    await flush();

    const [initial, change, unchanged] = next.mock.calls.map(([snapshot]) => snapshot);
    expect(initial.docChanges().map(ch => ch.type)).toEqual(["added", "added", "added"]);
    expect(change.docs[0]).toBe(initial.docs[1]);
    expect(change.docs[2]).not.toBe(initial.docs[2]);
    expect(change.docChanges()).toEqual([
      { type: "removed", doc: initial.docs[0], oldIndex: 0, newIndex: -1 },
      { type: "added", doc: change.docs[1], oldIndex: -1, newIndex: 1 },
      { type: "modified", doc: change.docs[2], oldIndex: 2, newIndex: 2 },
    ]);
    expect(unchanged.docs[2]).toBe(change.docs[2]);
    expect(unchanged.docChanges()).toEqual([]);
    stop();
    stop();
    frame.update(subscription, { documents: [] });
    await flush();
    expect(next).toHaveBeenCalledTimes(3);
    expect(frame.sent.slice(2).map(x => x.rpc)).toEqual([
      { jsonrpc: "2.0", method: "db.unsubscribe", params: { subscriptionId: subscription.rpc.id } },
    ]);
  });

  it("keeps document snapshot identity and closes pending operations on invalidation", async () => {
    const frame = load(await fixture());
    const db = await grant(frame);
    const doc = db.doc("scores/a");
    const next = vi.fn<(snapshot: Snapshot) => void>();
    const fail = vi.fn();
    doc.onSnapshot(next, fail);
    const subscription = frame.sent.at(-1)!;
    frame.reply(subscription, null);
    await flush();
    frame.update(subscription, null);
    await flush();
    frame.update(subscription, row("a"));
    await flush();
    frame.update(subscription, row("a"));
    await flush();
    expect(next.mock.calls[1][0]).toBe(next.mock.calls[0][0]);
    expect(next.mock.calls[2][0].exists).toBe(true);
    expect(next.mock.calls[3][0]).toBe(next.mock.calls[2][0]);

    const reading = doc.get();
    frame.deliver(subscription, { method: "runtime.invalidate" });
    frame.reply(frame.sent.at(-1)!, row("a"));
    frame.update(subscription, null);
    await expect(reading).rejects.toMatchObject({ code: "unavailable" });
    expect(next).toHaveBeenCalledTimes(4);
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({ code: "unavailable" }));
    expect(await frame.window.reslope.use("db")).toBeNull();
    await expect(doc.get()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("caps subscriptions before acknowledgement and frees a slot on unsubscribe or failure", async () => {
    const frame = load(await fixture());
    const db = await grant(frame);
    const doc = db.doc("scores/a");
    const next = vi.fn();
    const fail = vi.fn();
    const stops = Array.from({ length: 64 }, () => doc.onSnapshot(next));
    expect(() => db.collection("scores").onSnapshot(next)).toThrow("resource_exhausted");
    stops[0]();
    frame.reply(frame.sent[1], row("a"));
    const stop = doc.onSnapshot(next, fail);
    const subscription = frame.sent.at(-1)!;
    frame.deliver(subscription, {
      id: subscription.rpc.id, error: { code: -32000, message: "Denied", data: { code: "not_granted" } },
    });
    await flush();
    stop();
    expect(next).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({ code: "not_granted" }));
    const replacement = doc.onSnapshot(next);
    replacement();
    frame.hide();
    expect(await frame.window.reslope.use("db")).toBeNull();
  });

  it("rejects malformed or cross-collection results and releases timed-out subscriptions", async () => {
    const html = await fixture();
    vi.useFakeTimers();
    const frame = load(html);
    const db = await grant(frame);
    const get = db.collection("scores").get();
    frame.reply(frame.sent.at(-1)!, { documents: [row("a"), { ...row("a"), path: "private/a" }] });
    await expect(get).rejects.toMatchObject({ code: "unavailable" });
    const next = vi.fn();
    const fail = vi.fn();
    db.doc("scores/a").onSnapshot(next, fail);
    const subscription = frame.sent.at(-1)!;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fail).toHaveBeenCalledWith(expect.objectContaining({ code: "unavailable" }));
    expect(frame.sent.at(-1)?.rpc.method).toBe("db.unsubscribe");
    frame.reply(subscription, row("a"));
    expect(next).not.toHaveBeenCalled();
  });
});


it("discovers and calls the page connectors capability on the bound channel", async () => {
  const frame = load(await fixture({ declared: false }));
  const next = async () => {
    await vi.waitFor(() => expect(frame.sent.length).toBeGreaterThan(0));
    return frame.sent.shift()!;
  };
  const discovery = frame.evaluate('var live; window.reslope.use("connectors").then(value => { live = value; })');
  const use = await next();
  expect(use.rpc).toMatchObject({ method: "runtime.use", params: { name: "connectors", readerBinding: binding } });
  frame.reply(use, true);
  await discovery;
  const status = frame.evaluate("live.status()");
  const statusRequest = await next();
  expect(statusRequest.rpc).toMatchObject({ method: "runtime.call", params: { action: "connector_status" } });
  frame.reply(statusRequest, { connectors: [] });
  await expect(status).resolves.toEqual({ connectors: [] });

  const refresh = frame.evaluate('live.run("status")');
  const run = await next();
  expect(run.rpc).toMatchObject({ method: "runtime.call", params: { action: "connector_run", name: "status" } });
  frame.deliver(run, { id: run.rpc.id, error: { code: 403, message: "not_granted", data: { code: "not_granted" } } });
  await expect(refresh).rejects.toMatchObject({ code: "not_granted" });
});

it("discovers app alerts independently of db and exposes no permission prompt", async () => {
  const frame = load(dataRuntimeBootstrap(origin, binding, false));
  const use = frame.evaluate('window.reslope.use("alerts")');
  expect(frame.sent[0]?.rpc.params).toMatchObject({ name: "alerts" });
  frame.reply(frame.sent.shift()!, true);
  const alerts = await use;
  expect(Object.keys(alerts).sort()).toEqual(["cancel", "schedule", "status"]);
  const spec = { kind: "timer", at: Date.now() + 5000, id: "pause" };
  const scheduled = alerts.schedule(spec);
  expect(frame.sent[0].rpc).toMatchObject({ method: "alerts.call", params: { action: "schedule", ...spec } });
  frame.reply(frame.sent.shift()!, true);
  expect(await scheduled).toBe(true);
  const cancel = alerts.cancel("pause");
  expect(frame.sent[0].rpc.params).toEqual({ action: "cancel", id: "pause" });
  frame.reply(frame.sent.shift()!, true);
  expect(await cancel).toBe(true);
});

it("asks the trusted host to review one private record and returns only its decision", async () => {
  const frame = load(dataRuntimeBootstrap(origin, binding, true));
  const db = await grant(frame) as Db & { requestShare(path: string): Promise<boolean> };
  const path = "data/users/u_0123456789abcdefghijkl/private/activities/run";
  const result = db.requestShare(path);
  const call = frame.sent.at(-1)!;
  expect(call.rpc).toMatchObject({ method: "db.requestShare", params: { path } });
  frame.reply(call, true);
  expect(await result).toBe(true);
});

it("sends local drafts over the private database channel only after a write grant", async () => {
  const frame = load(await fixture());
  const opening = frame.window.reslope.use("db");
  frame.reply(frame.sent[0], { write: true });
  const db = await opening as Db & { local: { saveDraft(key: string, data: unknown): Promise<unknown>; getDraft(key: string): Promise<unknown> } };
  const data = frame.evaluate("({ set: 2, resumeAt: 123456 })");
  const saving = db.local.saveDraft("session", data);
  expect(frame.sent[1].rpc).toMatchObject({ method: "db.local", params: { action: "saveDraft", key: "session", data } });
  frame.reply(frame.sent[1], { local: true });
  expect(await saving).toBe(true);
  const reading = db.local.getDraft("session");
  frame.reply(frame.sent[2], { local: data });
  expect(await reading).toEqual(data);
  const readonly = load(await fixture());
  const viewer = await grant(readonly) as typeof db;
  await expect(viewer.local.getDraft("session")).rejects.toMatchObject({ code: "not_granted" });
  expect(readonly.sent).toHaveLength(1);
});
