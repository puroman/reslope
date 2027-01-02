import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindArtifactHost } from "../packages/artifact-host/src/artifact-host";
import { dataPageWriteHeader } from "@reslope/contracts/artifact-data-http";
import { ACCOUNT_HEADER } from "@reslope/contracts/features";
import { dataRuntimeProtocol, type RuntimeCapability, type RuntimeEnvelope, type RuntimeReply, type RuntimeRequest } from "@reslope/contracts/artifact-data-runtime";

const start = Date.UTC(2026, 0, 1);
const binding = "reader-binding";
const channelId = "a".repeat(32);
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const snapshot = () => Response.json({ document: null });
const stalled = (status: number, headers?: HeadersInit) => new Response(new ReadableStream(), { status, headers });
const streamHeaders = { "content-type": "text/event-stream" };
let dispose: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture({ onSaved, requestShare, alerts, pageWrites = false, commentComposer, confirmDownload, save, shareToken, account, runtime, discovery }: {
  onSaved?: () => void;
  alerts?: Parameters<typeof bindArtifactHost>[1]["alerts"];
  requestShare?: Parameters<typeof bindArtifactHost>[1]["requestShare"];
  runtime?: (url: URL, init: RequestInit) => Response | Promise<Response>;
  discovery?: Response;
  pageWrites?: boolean;
  shareToken?: string;
  account?: string | null;
  commentComposer?: Parameters<typeof bindArtifactHost>[1]["commentComposer"];
  confirmDownload?: Parameters<typeof bindArtifactHost>[1]["confirmDownload"];
  save?: Parameters<typeof bindArtifactHost>[1]["save"];
} = {}) {
  let receive: ((event: MessageEvent) => void) | undefined;
  const host = {
    crypto: globalThis.crypto,
    addEventListener(_type: "message", listener: typeof receive) { receive = listener; },
    removeEventListener() { receive = undefined; },
  };
  const document = Object.assign(new EventTarget(), { hidden: false });
  const frame = Object.assign(new EventTarget(), { contentWindow: { postMessage: vi.fn() }, isConnected: true });
  vi.stubGlobal("window", host);
  vi.stubGlobal("document", document);
  const port = {
    postMessage: vi.fn<(message: RuntimeEnvelope<RuntimeReply>) => void>(),
    close: vi.fn(),
    onmessage: undefined as ((event: MessageEvent) => void) | undefined,
  };
  const reads: { path: string; key: string | null; signal: AbortSignal; resolve: (response: Response) => void }[] = [];
  const events: AbortSignal[] = [];
  const times: ((answer: number | Response) => void)[] = [];
  const replies = () => port.postMessage.mock.calls.map(([message]) => message.rpc);
  const feedResponses: Response[] = [];
  let stream: ReadableStreamDefaultController<Uint8Array>;
  let holdReads = false;

  const accounts = new Map<string, string | null>();
  const request: typeof fetch = async (url, init) => {
    const target = new URL(String(url), "https://fixture.test");
    const path = target.pathname;
    accounts.set(path.replace("/api/v1/artifacts/site", ""), new Headers(init?.headers).get(ACCOUNT_HEADER));
    if (path.endsWith("/runtime") && runtime && init) return runtime(target, init);
    const signal = init!.signal!;
    if (path.endsWith("/events")) {
      events.push(signal);
      return feedResponses.shift() ?? new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          stream = controller;
          signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
        },
      }), { headers: streamHeaders });
    }
    if (path.endsWith("/freshness")) return new Promise(resolve => {
      times.push(answer => resolve(typeof answer === "number" ? Response.json({ updatedAt: answer }) : answer));
    });
    if (path.endsWith("/data")) return discovery ?? Response.json({}, { headers: pageWrites ? { [dataPageWriteHeader]: "session-write-binding" } : {} });
    return new Promise((resolve, reject) => {
      reads.push({ path: JSON.parse(String(init!.body)).path, key: new Headers(init?.headers).get("idempotency-key"), signal, resolve });
      if (!holdReads) resolve(snapshot());
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  };

  function send(rpc: RuntimeRequest, viaPort = false, sender = frame.contentWindow, channel = channelId) {
    const message: RuntimeEnvelope<RuntimeRequest> = {
      protocol: dataRuntimeProtocol.protocol, schemaVersion: dataRuntimeProtocol.schemaVersion, channelId: channel,
      rpc: { jsonrpc: "2.0", ...rpc },
    };
    // A script cannot create a trusted Event, so pass the fields the listeners read.
    const event = {
      isTrusted: true, data: message, source: sender, origin: "null", ports: rpc.method === "runtime.use" ? [port] : [],
    } as unknown as MessageEvent;
    if (viaPort) port.onmessage?.(event);
    else receive?.(event);
  }

  const emit = (event: string) => stream.enqueue(new TextEncoder().encode(`event: ${event}\ndata: {}\n\n`));
  const visibility = (hidden: boolean) => {
    document.hidden = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  async function connect(name: RuntimeCapability) {
    const reader = bindArtifactHost(frame as unknown as HTMLIFrameElement, {
      binding, slug: "site", versionId: "version", onSaved, requestShare, alerts, commentComposer, confirmDownload, save, shareToken, account,
    }, request);
    dispose = reader.dispose;
    frame.dispatchEvent(new Event("load"));
    send({ id: 1, method: "runtime.use", params: { name, readerBinding: binding } });
    await tick();
    return reader;
  }
  async function subscribe(count: number, hello = true) {
    await connect("db");
    for (let index = 0; index < count; index++) {
      send({ id: index + 2, method: "db.subscribe", params: { action: "get", path: `scores/${index}` } });
    }
    await tick();
    if (hello) {
      emit("hello");
      await tick(1000);
    }
    reads.length = 0;
    holdReads = true;
  }
  return { frame, reads, events, accounts, times, replies, emit, connect, subscribe, send, visibility, feedResponses, load: () => frame.dispatchEvent(new Event("load")), disconnect: () => stream.close(), unbind: () => dispose?.() };
}

it.each([["person-1", "person-1"], [null, "visitor"], [undefined, null]])("names the person that the view was opened for (%s) in every request", async (account, sent) => {
  const { subscribe, send, accounts } = fixture({ account, pageWrites: true, runtime: () => Response.json({}) });
  await subscribe(1);
  send({ id: 5, method: "db.get", params: { action: "get", path: "scores/open" } });
  send({ id: 6, method: "runtime.call", params: { action: "metadata" } }, true);
  await tick();
  expect([...accounts.keys()].sort()).toEqual(["/data", "/data/read", "/data/runtime", "/events"]);
  expect(new Set(accounts.values())).toEqual(new Set([sent]));
});

it("ignores messages from another frame or channel and rejects routing parameters", async () => {
  const { reads, replies, send, subscribe } = fixture({ pageWrites: true });
  await subscribe(0, false);
  const params = { action: "get", path: "scores/open" } as const;
  const get = { id: 2, method: "db.get", params } as const;
  const routedRead = { ...params, slug: "another-site" };
  const routedWrite = { action: "set", path: params.path, data: {}, versionId: "another-version" } as const;
  send(get, false, { postMessage: vi.fn() });
  send(get, false, undefined, "b".repeat(32));
  send({ id: 3, method: "db.subscribe", params: routedRead });
  send({ id: 4, method: "db.write", params: routedWrite }, true);
  await tick();

  expect(reads).toHaveLength(0);
  expect(replies().slice(1)).toMatchObject([
    { id: 3, error: { data: { code: "invalid_argument" } } },
    { id: 4, error: { data: { code: "invalid_argument" } } },
  ]);
});

it("returns false when the server does not grant connectors", async () => {
  const runtime = vi.fn(() => Response.json({ db: "granted" }));
  const { replies, connect } = fixture({ runtime });
  await connect("connectors");
  expect(replies().at(-1)).toMatchObject({ id: 1, result: false });
  expect(runtime).toHaveBeenCalledOnce();
});

it("accepts self-publication only on the current reader port and rejects frame routing", async () => {
  const { reads, replies, send, subscribe, load } = fixture();
  await subscribe(0, false);
  const params = [{ path: "index.html", content: "<p>Updated</p>" }];
  const publish = { id: 2, method: "artifact.publish", params } as const;
  send(publish);
  send(publish, true, undefined, "b".repeat(32));
  const routedPublish = [{ ...params[0], versionId: "another-version" }];
  send({ ...publish, id: 3, params: routedPublish }, true);
  await tick();
  expect(reads).toHaveLength(0);
  expect(replies().slice(1)).toMatchObject([{ id: 3, error: { data: { code: "invalid_argument" } } }]);

  send(publish, true);
  expect(reads).toHaveLength(1);
  load();
  expect(reads[0].signal.aborted).toBe(true);
  reads[0].resolve(Response.json({ versionId: "ver_new" }));
  await tick();
  expect(replies().some(reply => "id" in reply && reply.id === 2)).toBe(false);
});

it("retires an edit-link reader while its committed publication response is in flight", async () => {
  const { reads, events, replies, emit, subscribe, send } = fixture({ shareToken: "edit-link" });
  await subscribe(1);
  const read = { id: 4, method: "db.get", params: { action: "get", path: "scores/open" } } as const;
  const publish = { id: 5, method: "artifact.publish", params: "<p>Saved</p>" } as const;
  send(read);
  send(publish, true);
  const [reading, publishing] = reads;

  emit("revoke");
  await tick();
  expect(reading.signal.aborted).toBe(true);
  expect(events[0].aborted).toBe(true);
  expect(publishing.signal.aborted).toBe(false);
  expect(replies().at(-1)).toEqual(expect.objectContaining({
    method: "runtime.retire", params: { publicationIds: [5] },
  }));

  send({ ...read, id: 6 });
  send({ ...publish, id: 7 }, true);
  send({ id: 8, method: "runtime.call", params: { action: "metadata" } }, true);
  send({ id: 9, method: "runtime.use", params: { name: "db", readerBinding: binding } }, false, undefined, "b".repeat(32));
  await tick();
  expect(reads).toHaveLength(2);

  publishing.resolve(Response.json({ versionId: "ver_saved", title: "Unexpected metadata" }));
  await tick();
  expect(replies().slice(-2)).toMatchObject([
    { id: 5, result: { versionId: "ver_saved" } },
    { method: "runtime.invalidate" },
  ]);
  expect(replies().at(-2)).toEqual(expect.objectContaining({ result: { versionId: "ver_saved" } }));
});

it("closes immediately on stream revocation without a pending publication", async () => {
  const { events, replies, emit, subscribe } = fixture({ shareToken: "edit-link" });
  await subscribe(1);
  emit("revoke");
  await tick();
  expect(events[0].aborted).toBe(true);
  expect(replies().at(-1)).toMatchObject({ method: "runtime.invalidate" });
});

it("never acknowledges a refused publication after stream revocation", async () => {
  const { reads, replies, emit, subscribe, send } = fixture({ shareToken: "edit-link" });
  await subscribe(1);
  send({ id: 3, method: "artifact.publish", params: "<p>Denied</p>" }, true);
  emit("revoke");
  await tick();
  reads[0].resolve(Response.json({ error: "site not found" }, { status: 404 }));
  await tick();
  expect(replies().slice(-2)).toMatchObject([
    { id: 3, error: { data: { code: "unavailable" } } },
    { method: "runtime.invalidate" },
  ]);
});

it.each(["load", "unbind", "pagehide"] as const)("cancels an acknowledgement when the retired document ends via %s", async action => {
  const f = fixture({ shareToken: "edit-link" });
  await f.subscribe(1);
  f.send({ id: 3, method: "artifact.publish", params: "<p>Saved</p>" }, true);
  f.emit("revoke");
  await tick();
  expect(f.reads[0].signal.aborted).toBe(false);
  if (action === "pagehide") f.send({ method: "runtime.close" });
  else f[action]();
  expect(f.reads[0].signal.aborted).toBe(true);
  f.reads[0].resolve(Response.json({ versionId: "ver_saved" }));
  await tick();
  expect(f.replies().some(reply => "id" in reply && reply.id === 3)).toBe(false);
});

it("opens the composer only on the bound port, with a fresh grant and a live frame", async () => {
  const open = vi.fn(() => true);
  const { reads, replies, send, subscribe, load } = fixture({ commentComposer: { current: open } });
  await subscribe(0, false);
  const composer = { id: 2, method: "comments.openComposer", params: {} } as const;
  const forged = { target: { kind: "html", schemaVersion: 1, selector: "h1",
    viewport: { width: 800, height: 600 }, filePath: "other.html" } } as const;
  send(composer);
  send(composer, true, undefined, "b".repeat(32));
  send({ ...composer, id: 3, params: forged }, true);
  await tick();
  expect(reads).toHaveLength(0);
  expect(replies().at(-1)).toMatchObject({ id: 3, error: { data: { code: "invalid_argument" } } });

  send(composer, true);
  reads[0].resolve(Response.json({}));
  await tick();
  expect(open).not.toHaveBeenCalled();
  expect(replies().at(-1)).toMatchObject({ id: 2, error: { data: { code: "unavailable" } } });

  send({ ...composer, id: 4 }, true);
  reads[1].resolve(Response.json({ comments: "granted" }));
  await tick();
  expect(open).toHaveBeenCalledTimes(1);
  expect(replies().at(-1)).toMatchObject({ id: 4, result: true });

  send({ ...composer, id: 5 }, true);
  load();
  expect(reads[2].signal.aborted).toBe(true);
  reads[2].resolve(Response.json({ comments: "granted" }));
  await tick();
  expect(open).toHaveBeenCalledTimes(1);
});

it("tells the page that the composer opened once a reader that takes its time says so", async () => {
  const answers: ((opened: boolean) => void)[] = [], open = vi.fn((_target: unknown, _signal: AbortSignal) => new Promise<boolean>(resolve => { answers.push(resolve); }));
  const { reads, replies, send, subscribe, load } = fixture({ commentComposer: { current: open } });
  await subscribe(0, false);
  for (const [index, reply] of [{ result: true }, { error: { data: { code: "unavailable" } } }].entries()) {
    const id = index + 2, before = replies().length;
    send({ id, method: "comments.openComposer", params: {} }, true);
    reads[index].resolve(Response.json({ comments: "granted" }));
    await tick(5000);
    expect(replies()).toHaveLength(before);
    answers[index](index === 0);
    await tick();
    expect(replies().at(-1)).toMatchObject({ id, ...reply });
  }
  // And that reader hears when the page is gone.
  send({ id: 4, method: "comments.openComposer", params: {} }, true);
  reads[2].resolve(Response.json({ comments: "granted" }));
  await tick();
  expect(open.mock.calls[2][1].aborted).toBe(false);
  load();
  expect(open.mock.calls[2][1].aborted).toBe(true);
});

it("serializes downloads on the bound port and cancels a pending confirmation on navigation", async () => {
  const confirmDownload = vi.fn((_filename, _size, signal: AbortSignal) => new Promise<boolean>(resolve => {
    signal.addEventListener("abort", () => resolve(false), { once: true });
  }));
  const { reads, replies, send, subscribe, load } = fixture({ confirmDownload });
  await subscribe(0, false);
  const save = { id: 2, method: "downloads.save", params: { filename: "notes.txt", data: new Blob(["hello"]) } } as const;
  send(save);
  send(save, true, undefined, "b".repeat(32));
  expect(reads).toHaveLength(0);
  send(save, true);
  send({ ...save, id: 3 }, true);
  expect(reads).toHaveLength(1);
  expect(replies().at(-1)).toMatchObject({ id: 3, error: { data: { code: "rate_limited" } } });

  reads[0].resolve(Response.json({ downloads: "granted" }));
  await tick();
  expect(confirmDownload).toHaveBeenCalledWith("notes.txt", 5, expect.any(AbortSignal));
  const signal = confirmDownload.mock.calls[0][2];
  load();
  await tick();
  expect(signal.aborted).toBe(true);
  expect(replies().at(-1)).toMatchObject({ id: 3 });
});

it("waits for a save that asks the viewer again, and passes on what came of it", async () => {
  const save = vi.fn<(data: Blob, filename: string) => Promise<boolean>>();
  const { reads, replies, send, subscribe } = fixture({ confirmDownload: async () => true, save });
  await subscribe(0, false);
  for (const [id, came, reply] of [[2, async () => true, { result: { status: "saved" } }], [3, async () => false, { error: { data: { code: "declined" } } }], [4, async () => { throw new Error("No space"); }, { error: { data: { code: "unavailable" } } }]] as const) {
    save.mockImplementationOnce(came);
    send({ id, method: "downloads.save", params: { filename: "notes.txt", data: new Blob(["hello"]) } }, true);
    for (const _check of ["before", "after"]) { reads.at(-1)!.resolve(Response.json({ downloads: "granted" })); await tick(); }
    expect(replies().at(-1)).toMatchObject({ id, ...reply });
  }
  expect(save).toHaveBeenLastCalledWith(expect.any(Blob), "notes.txt");
});

it("saves nothing once the page is gone, even when the viewer agreed", async () => {
  const save = vi.fn();
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: save }));
  const { frame, reads, send, subscribe } = fixture({ confirmDownload: async () => true });
  await subscribe(0, false);
  send({ id: 2, method: "downloads.save", params: { filename: "notes.txt", data: new Blob(["hello"]) } }, true);
  reads[0].resolve(Response.json({ downloads: "granted" }));
  await tick();
  expect(reads).toHaveLength(2);
  frame.isConnected = false;
  reads[1].resolve(Response.json({ downloads: "granted" }));
  await tick();
  expect(save).not.toHaveBeenCalled();
});

it("coalesces continuous data events and serves pending subscriptions in order with four refreshes in flight", async () => {
  const { reads, emit, subscribe, send } = fixture();
  await subscribe(9);
  for (let frame = 0; frame < 10; frame++) {
    emit("data");
    await tick(100);
    expect(reads.length).toBeLessThanOrEqual(4);
  }
  expect(reads.map(read => read.path)).toEqual(["scores/0", "scores/1", "scores/2", "scores/3"]);
  send({ method: "db.unsubscribe", params: { subscriptionId: 6 } });
  for (let index = 0; index < 4; index++) {
    reads[index].resolve(snapshot());
    await tick();
  }
  expect(reads.slice(4).map(read => read.path)).toEqual(["scores/5", "scores/6", "scores/7", "scores/8"]);
  reads[4].resolve(snapshot());
  await tick();
  expect(reads.slice(8).map(read => read.path)).toEqual(["scores/0"]);
});

it("shares the latest Retry-After across subscriptions and gives queued work a turn before retrying", async () => {
  const { reads, emit, subscribe } = fixture();
  await subscribe(7);
  emit("data");
  await tick(1000);
  reads[0].resolve(new Response(null, { status: 429, headers: { "Retry-After": "3" } }));
  const until = Date.now() + 5000;
  reads[1].resolve(new Response(null, { status: 429, headers: { "Retry-After": new Date(until).toUTCString() } }));
  reads[2].resolve(snapshot());
  reads[3].resolve(snapshot());
  await tick();
  emit("data");
  await tick(4999);
  expect(reads).toHaveLength(4);
  await tick(1);
  expect(reads.slice(4).map(read => read.path)).toEqual(["scores/4", "scores/5", "scores/6", "scores/0"]);
});

it("aborts in-flight reads and clears the event window on unbind", async () => {
  const { reads, events, emit, subscribe, unbind } = fixture();
  await subscribe(6);
  emit("data");
  await tick(1000);
  expect(reads).toHaveLength(4);
  emit("data");
  await tick();
  unbind();
  await tick();
  expect(reads.every(read => read.signal.aborted)).toBe(true);
  expect(events[0].aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it("backs off transient reads with jitter at the cap and cancels pending work on the last unsubscribe", async () => {
  const { reads, emit, subscribe, send, events } = fixture();
  await subscribe(1);
  emit("data");
  await tick(1000);
  for (const [index, delay] of [750, 1500, 3000, 6000, 12_000, 22_500, 22_500].entries()) {
    reads[index].resolve(new Response(null, { status: 503 }));
    await tick(delay - 1);
    expect(reads).toHaveLength(index + 1);
    await tick(1);
    expect(reads).toHaveLength(index + 2);
  }
  reads.at(-1)!.resolve(new Response(null, { status: 503 }));
  await tick();
  send({ method: "db.unsubscribe", params: { subscriptionId: 2 } });
  expect(events[0].aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  { id: 3, method: "db.get", params: { action: "get", path: "scores/open" } },
  { id: 3, method: "db.write", params: { action: "delete", path: "scores/open" } },
  { id: 3, method: "runtime.call", params: { action: "roles" } },
] as const)("ends access as soon as $method is denied, without waiting for the rest of the answer", async denied => {
  const { reads, replies, send, subscribe } = fixture({ pageWrites: true });
  await subscribe(0, false);
  send({ id: 2, method: "runtime.call", params: { action: "me" } }, true);
  send(denied, denied.method !== "db.get");
  reads[1].resolve(stalled(404));
  await tick();
  expect(replies().at(-1)).toMatchObject({ method: "runtime.invalidate" });
  reads[0].resolve(Response.json({ id: "viewer", email: "viewer@example.test" }));
  await tick();
  expect(replies().some(reply => "id" in reply && reply.id === 2)).toBe(false);
});

it("grants data from the headers of the discovery answer", async () => {
  const { replies, connect } = fixture({ discovery: stalled(200, { [dataPageWriteHeader]: "session-write-binding" }) });
  await connect("db");
  expect(replies()).toMatchObject([{ id: 1, result: { write: true } }]);
});

it("hides the time of the last change as soon as it is denied", async () => {
  const { times, connect } = fixture();
  const reader = await connect("db");
  const shown = vi.fn();
  reader.watchFreshness(shown);
  times[0](stalled(404));
  await tick();
  expect(shown).toHaveBeenLastCalledWith(undefined);
});

it("reports a full reader before it looks at a write", async () => {
  const { replies, send, subscribe } = fixture({ pageWrites: true });
  await subscribe(0, false);
  for (let id = 2; id < 130; id++) send({ id, method: "db.get", params: { action: "get", path: "scores/open" } });
  send({ id: 130, method: "db.write", params: { action: "set", path: "scores/open", data: { text: "x".repeat(2 ** 21) } } }, true);
  expect(replies().at(-1)).toMatchObject({ id: 130, error: { data: { code: "resource_exhausted" } } });
});

it("retries a batch with one key and refreshes each affected subscription before confirming", async () => {
  const { reads, replies, send, subscribe } = fixture({ pageWrites: true });
  await subscribe(3, false);
  const writes = [0, 2].map(i => ({ action: "delete" as const, path: `scores/${i}`, if_version: 5 }));
  send({ id: 5, method: "db.write", params: { action: "batch", writes, operationKey: "finish" } }, true);
  reads[0].resolve(new Response(null, { status: 503 }));
  await tick();
  expect(reads.map(r => r.key)).toEqual(["page:finish", "page:finish"]);
  reads[1].resolve(Response.json({ generation: 5, writes }));
  await tick();
  expect(reads.slice(2).map(r => r.path)).toEqual(["scores/0", "scores/2"]);
  for (const read of reads.slice(2)) read.resolve(snapshot());
  await tick();
  expect(replies().at(-1)).toMatchObject({ id: 5, result: true });
});

it("reports app use to the reader only after a confirmed save", async () => {
  const onSaved = vi.fn();
  const { reads, send, subscribe } = fixture({ pageWrites: true, onSaved });
  await subscribe(0, false);
  const write = { id: 2, method: "db.write", params: { action: "delete", path: "scores/open" } } as const;
  send(write, true);
  reads[0].resolve(Response.json({}, { status: 409 }));
  await tick();
  expect(onSaved).not.toHaveBeenCalled();
  send({ ...write, id: 3 }, true);
  reads[1].resolve(Response.json({ generation: 3, writes: [{ path: "scores/open" }] }));
  await tick();
  expect(onSaved).toHaveBeenCalledOnce();
});

it("still reads why a write was refused when the session changed", async () => {
  const { reads, replies, send, subscribe } = fixture({ pageWrites: true });
  await subscribe(0, false);
  const write = { id: 2, method: "db.write", params: { action: "delete", path: "scores/open" } } as const;
  send(write, true);
  reads[0].resolve(Response.json({ code: "not_granted", refresh_binding: true }, { status: 403 }));
  await tick();
  expect(replies().at(-1)).toMatchObject({ id: 2, error: { data: { code: "not_granted", refreshBinding: true } } });
  send({ ...write, id: 3 }, true);
  expect(reads).toHaveLength(1);
  expect(replies().at(-1)).toMatchObject({ id: 3, error: { data: { code: "not_granted" } } });
});

it("asks again when the data changes while the time of the last change is loading", async () => {
  const { times, emit, connect } = fixture();
  const reader = await connect("db");
  const shown = vi.fn();
  reader.watchFreshness(shown);
  times[0](start);
  await tick();
  emit("hello");
  await tick();
  expect(times).toHaveLength(2);
  emit("data");
  await tick(1000);
  times[1](start);
  await tick();
  expect(times).toHaveLength(3);
  times[2](start + 1000);
  await tick();
  expect(shown).toHaveBeenLastCalledWith(start + 1000);
  expect(times).toHaveLength(3);
});

it.each([401, 403, 404, 410])("invalidates immediately and stops polling and reconnecting when the feed returns %d", async status => {
  const { events, replies, subscribe, visibility, feedResponses } = fixture();
  feedResponses.push(new Response(null, { status }));
  await subscribe(2, false);
  expect(replies().filter(rpc => "method" in rpc && rpc.method === "runtime.invalidate")).toHaveLength(1);
  expect(events[0].aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  visibility(true);
  visibility(false);
  await tick(60_000);
  expect(events).toHaveLength(1);
});

it("keeps polling while backing off a transient feed failure, including across visibility changes", async () => {
  const { reads, events, replies, subscribe, visibility, feedResponses, emit, disconnect, unbind } = fixture();
  feedResponses.push(new Response(null, { status: 429, headers: { "Retry-After": "35" } }),
    new Response(null, { status: 503 }));
  await subscribe(1, false);
  visibility(true);
  visibility(false);
  await tick(30_000);
  expect(events).toHaveLength(1);
  expect(reads).toHaveLength(1);
  reads[0].resolve(snapshot());
  await tick(4999);
  expect(events).toHaveLength(1);
  await tick(1);
  expect(events).toHaveLength(2);
  await tick(7499);
  expect(events).toHaveLength(2);
  await tick(1);
  expect(events).toHaveLength(3);
  emit("hello");
  await tick();
  expect(reads).toHaveLength(2);
  reads[1].resolve(snapshot());
  await tick();
  disconnect();
  await tick(3749);
  expect(events).toHaveLength(3);
  await tick(1);
  expect(events).toHaveLength(4);
  expect(replies().some(rpc => "method" in rpc && rpc.method === "runtime.invalidate")).toBe(false);
  unbind();
  await tick();
  expect(events[3].aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});


it("routes connector calls through the reader's bound version and relays a denied run", async () => {
  const fetchedAt = new Date(start).toISOString();
  const runtime = vi.fn((url: URL, init: RequestInit) => {
    expect(url.pathname + url.search).toBe("/api/v1/artifacts/site/data/runtime?version_id=version");
    expect(new Headers(init.headers).get("x-artifact-share")).toBe("share");
    const input = JSON.parse(String(init.body));
    if (input.action === "permissions") return Response.json({ connectors: "granted" });
    if (input.action === "connector_status") return Response.json({ connectors: [{ name: "status", state: "live" }] });
    return input.name === "status" ? Response.json({ code: "ok", fetchedAt })
      : Response.json({ code: "not_granted" }, { status: 403 });
  });
  const { connect, send, replies } = fixture({ shareToken: "share", runtime });
  await connect("connectors");
  expect(replies()).toMatchObject([{ id: 1, result: true }]);
  send({ id: 2, method: "runtime.call", params: { action: "connector_run", name: "status" } });
  send({ id: 3, method: "runtime.call", params: { action: "connector_run", name: "protected" } }, true);
  send({ id: 4, method: "runtime.call", params: { action: "connector_run", name: "status" } }, true);
  send({ id: 5, method: "runtime.call", params: { action: "connector_status" } }, true);
  await tick();
  expect(runtime).toHaveBeenCalledTimes(4);
  expect(replies().sort((a, b) => ("id" in a ? a.id : 0) - ("id" in b ? b.id : 0))).toMatchObject([
    { id: 1, result: true },
    { id: 3, error: { code: 403, data: { code: "not_granted" } } },
    { id: 4, result: { code: "ok", fetchedAt } },
    { id: 5, result: { connectors: [{ name: "status", state: "live" }] } },
  ]);
});

it("checks app alerts on the private channel and never accepts consent, recipients or text from the app", async () => {
  let allowed = true;
  const alerts = vi.fn(() => Promise.resolve(true));
  const runtime = () => Response.json(allowed ? { alerts: "granted" } : {});
  const { connect, replies, send } = fixture({ account: "account", alerts, runtime });
  await connect("alerts");
  expect(replies()[0]).toMatchObject({ result: true });
  const params = { action: "schedule", id: "stretch", kind: "timer", at: start + 5000 } as const;
  const schedule = { method: "alerts.call", params, id: 2 } as const;
  send(schedule);
  send({ ...schedule, params: { ...params, body: "spoof", account: "other" } } as unknown as RuntimeRequest, true);
  send({ ...schedule, id: 3, params: { action: "allow" } } as unknown as RuntimeRequest, true);
  send({ ...schedule, id: 6, params: { ...params, kind: "rest" } } as unknown as RuntimeRequest, true);
  await tick();
  expect(alerts).not.toHaveBeenCalled();
  expect(replies().slice(1)).toMatchObject([2, 3, 6].map(id => ({ id, error: { data: { code: "invalid_argument" } } })));
  send({ ...schedule, id: 4 }, true);
  await tick();
  expect(alerts).toHaveBeenCalledOnce();
  expect(alerts.mock.calls[0]).toMatchObject([params, expect.any(AbortSignal)]);
  allowed = false;
  send({ ...schedule, id: 5 }, true);
  await tick();
  expect(alerts).toHaveBeenCalledOnce();
  expect(replies().at(-1)).toMatchObject({ id: 5, error: { data: { code: "unavailable" } } });
});

it("hides alerts on hosts without controls", async () => {
  const { connect, replies } = fixture({ runtime: () => Response.json({ alerts: "granted" }) });
  await connect("alerts");
  expect(replies()[0]).toMatchObject({ result: false });
});

it("opens a personal sharing review only on the granted private port and closes it with the frame", async () => {
  const requestShare = vi.fn((_path: string, _signal: AbortSignal) => new Promise<boolean>(() => {}));
  const f = fixture({ requestShare, pageWrites: true });
  await f.connect("db");
  const call = { id: 2, method: "db.requestShare", params: { path: "data/users/me/private/activities/run" } } as const;
  f.send(call);
  expect(requestShare).not.toHaveBeenCalled();
  f.send(call, true);
  expect(requestShare).toHaveBeenCalledWith(call.params.path, expect.anything());
  f.unbind();
  expect(requestShare.mock.calls[0][1].aborted).toBe(true);
});

it("does not resurrect a cancelled app alert if the earlier permission check finishes last", async () => {
  const alerts = vi.fn(async (_request: unknown) => true);
  const answer = () => Response.json({ alerts: "granted" });
  let resume!: (value: Response) => void;
  let calls = 0;
  const runtime = () => ++calls === 2 ? new Promise<Response>(resolve => { resume = resolve; }) : answer();
  const { connect, send, replies } = fixture({ account: "person", alerts, runtime });
  await connect("alerts");
  send({ id: 2, method: "alerts.call", params: { action: "schedule", id: "timer", kind: "timer", at: start + 10000 } }, true);
  send({ id: 3, method: "alerts.call", params: { action: "cancel", id: "timer" } }, true);
  await tick();
  resume(answer());
  await tick();
  expect(alerts.mock.calls.map(([request]) => request)).toEqual([{ action: "cancel", id: "timer" }]);
  expect(replies()).toContainEqual(expect.objectContaining({ id: 2, result: false }));
});
