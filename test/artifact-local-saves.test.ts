import { IDBFactory } from "fake-indexeddb";
import { beforeEach, expect, it, vi } from "vitest";
import { DATA_RECEIPT_WINDOW_MS } from "@reslope/contracts/artifact-data";
import { localSaves } from "../packages/artifact-host/src/local-saves";
import type { SiteReply } from "../packages/artifact-host/src/artifact-runtime/messages";
import type { SiteRequest } from "../packages/artifact-host/src/artifact-runtime/calls";

const scope = { basePath: "/team", siteId: "cup", account: "alice", versionId: "v1" };
const key = "workout-0001";
const body = JSON.stringify({ action: "batch", writes: [{ action: "update", path: "runs/one", if_version: 7, data: { minutes: 23 } }] });
const ok = { status: 200, writeBinding: "bound", dbDisabled: false, retryDelay: 0 };
const receipt = { ...ok, data: { generation: 9, writes: [{ path: "runs/one", version: 8 }] } };
let storage: IDBFactory;
beforeEach(() => { storage = new IDBFactory(); });

function reader(overrides: Partial<typeof scope> = {}) {
  const site = vi.fn(async ({ path }: SiteRequest): Promise<SiteReply | null> => path === "" ? ok : receipt);
  const changed = vi.fn();
  const showWrite = vi.fn(async () => {});
  const saves = localSaves({ ...scope, ...overrides }, { storage, site, changed, showWrite, binding: () => "bound" });
  return { ...saves, site, changed, showWrite };
}

it("resumes a JSON draft for the same account and stable artifact across reader versions only", async () => {
  const data = { set: 2, restUntil: 123456, weight: 30 };
  await reader().call({ action: "saveDraft", key, data });
  const read = { action: "getDraft", key };
  expect(await reader({ versionId: "v2" }).call(read)).toEqual(data);
  for (const other of [{ account: "bea" }, { siteId: "other" }, { basePath: "/other" }]) {
    expect(await reader(other).call(read)).toBeNull();
  }
  await expect(reader().call({ action: "getDraft", key, account: "bea" })).rejects.toMatchObject({ data: { code: "invalid_argument" } });
  await expect(reader().call({ action: "saveDraft", key, data: { bad: Infinity } })).rejects.toBeDefined();
  await reader().call({ action: "clearDraft", key });
  expect(await reader().call(read)).toBeNull();
});

it("commits locally before sending, then replays a lost response once with the identical conditional write and key", async () => {
  const first = reader();
  first.site.mockImplementation(async ({ path }) => {
    if (!path) return ok;
    expect(await reader().call({ action: "status", key })).toBe("pending");
    return null;
  });
  expect(await first.write("page:" + key, body)).toMatchObject({ data: { code: "pending" } });
  const other = reader({ account: "bea" });
  await other.resume();
  expect(other.site).not.toHaveBeenCalled();
  const again = reader();
  await Promise.all([again.resume(), again.resume()]);
  expect(again.site.mock.calls.map(([request]) => request.path)).toEqual(["", "/write"]);
  expect(again.site.mock.calls[1][0]).toMatchObject({ body, write: { key: "page:" + key, binding: "bound" } });
  expect(again.showWrite).toHaveBeenCalled();
  expect(again.changed).toHaveBeenLastCalledWith("synced");
  expect(await reader().call({ action: "retry", key })).toBe("synced");
  expect(await reader().call({ action: "status", key })).toBe("synced");
});

it("retains conflicts, refuses changed retries and never automatically overwrites either edit", async () => {
  const page = reader();
  page.site.mockImplementation(async ({ path }) => path ? { ...ok, status: 409 } : ok);
  expect(await page.write("page:" + key, body)).toMatchObject({ data: { code: "conflict" } });
  const again = reader();
  expect(await again.call({ action: "status", key })).toBe("conflict");
  expect(await again.call({ action: "getPending", key })).toEqual(JSON.parse(body));
  expect(await again.write("page:" + key, body.replace("23", "24"))).toMatchObject({ data: { code: "conflict" } });
  await again.resume();
  expect(again.site).not.toHaveBeenCalled();
  expect(await again.conflicts()).toEqual([{ operationKey: key, versionId: "v1", ...JSON.parse(body) }]);
  await again.call({ action: "resolve", key });
  expect(await again.call({ action: "status", key })).toBeNull();
});

it.each([
  [{ ...ok, status: 401 }, "blocked"],
  [{ ...ok, writeBinding: null }, "blocked"],
  [{ ...ok, writeBinding: "other-version" }, "conflict"],
] as const)("requires fresh access and a matching page binding before replay (%j)", async (grant, expected) => {
  const page = reader();
  page.site.mockResolvedValue(null);
  await page.write("page:" + key, body);
  const again = reader();
  again.site.mockResolvedValue(grant);
  await again.resume();
  expect(again.site.mock.calls.map(([request]) => request.path)).toEqual([""]);
  expect(await again.call({ action: "status", key })).toBe(expected);
});

it("keeps an edit for review when code changed or an uncertain attempt outlived its receipt", async () => {
  for (const versionId of ["v2", "v1"]) {
    storage = new IDBFactory();
    const page = reader();
    page.site.mockImplementation(async ({ path }) => path ? null : ok);
    await page.write("page:" + key, body);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + (versionId === "v1" ? DATA_RECEIPT_WINDOW_MS + 1 : 0));
    try {
      const again = reader({ versionId });
      await again.resume();
      expect(again.site).not.toHaveBeenCalled();
      expect(await again.call({ action: "status", key })).toBe("conflict");
    } finally { now.mockRestore(); }
  }
});

it("binds the queue to the reader port, account and version, then drains when the connection returns", async () => {
  const { bindArtifactHost } = await import("../packages/artifact-host/src/artifact-host");
  const { dataPageWriteHeader } = await import("@reslope/contracts/artifact-data-http");
  const host = Object.assign(new EventTarget(), { indexedDB: storage, crypto });
  const listeners = vi.spyOn(host, "addEventListener");
  vi.stubGlobal("window", host);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  const frame = Object.assign(new EventTarget(), { contentWindow: { postMessage() {} }, isConnected: true });
  const port = { postMessage: vi.fn(), close() {}, onmessage: undefined as ((event: MessageEvent) => void) | undefined };
  let online = false;
  const request = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (!online && !String(url).includes("?")) throw new TypeError("offline");
    return String(url).includes("/write") ? Response.json(receipt.data) : Response.json({}, { headers: { [dataPageWriteHeader]: "bound" } });
  });
  const changed = vi.fn();
  const bridge = bindArtifactHost(frame as unknown as HTMLIFrameElement, {
    binding: "reader", slug: "app", versionId: "v1", account: "alice",
    local: { basePath: "/team", siteId: "cup", changed },
  }, request);
  try {
    const listener = listeners.mock.calls.find(([name]) => name === "message")![1] as EventListener;
    const event = (rpc: object, ports: unknown[] = []) => ({
      source: frame.contentWindow, origin: "null", isTrusted: true, ports,
      data: { protocol: "artifact-runtime", schemaVersion: 1, channelId: "b".repeat(32), rpc: { jsonrpc: "2.0", ...rpc } },
    }) as unknown as MessageEvent;
    frame.dispatchEvent(new Event("load"));
    listener(event({ method: "runtime.use", id: 1, params: { name: "db", readerBinding: "reader" } }, [port]));
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledTimes(1));
    const save = { method: "db.write", id: 2, params: { ...JSON.parse(body), operationKey: key } };
    listener(event(save));
    expect(request).toHaveBeenCalledTimes(1);
    port.onmessage!(event(save));
    await vi.waitFor(() => expect(port.postMessage.mock.calls[1]?.[0].rpc.error.data.code).toBe("pending"));
    expect(changed).toHaveBeenLastCalledWith("pending");
    online = true;
    host.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith("synced"));
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/artifacts/app/data?version_id=v1", "/api/v1/artifacts/app/data", "/api/v1/artifacts/app/data", "/api/v1/artifacts/app/data/write?version_id=v1",
    ]);
    for (const [, init] of request.mock.calls) expect(new Headers(init?.headers).get("reslope-account")).toBe("alice");
    const headers = new Headers(request.mock.calls.at(-1)![1]?.headers);
    expect(headers.get("idempotency-key")).toBe("page:" + key);
    expect(headers.get(dataPageWriteHeader)).toBe("bound");
  } finally {
    bridge.dispose();
    vi.unstubAllGlobals();
  }
});

it("requires an explicit retry after access is blocked and releases the saved data on success", async () => {
  const first = reader();
  first.site.mockResolvedValue({ ...ok, status: 403 });
  expect(await first.write("page:" + key, body)).toMatchObject({ data: { code: "not_granted" } });
  const again = reader();
  await again.resume();
  expect(again.site).not.toHaveBeenCalled();
  await again.retry();
  expect(await again.call({ action: "status", key })).toBe("synced");
  expect(await again.call({ action: "getPending", key })).toBeNull();
  expect(await again.write("page:" + key, body)).toBeUndefined();
  expect(again.site).toHaveBeenCalledTimes(2);
});

it("preserves other tabs' drafts and the previous value when a draft exceeds quota", async () => {
  await Promise.all(["one", "two"].map(key => reader().call({ action: "saveDraft", key, data: { key } })));
  await expect(reader().call({ action: "saveDraft", key: "one", data: { huge: "x".repeat(262144) } })).rejects.toMatchObject({ data: { code: "quota_exceeded" } });
  for (const key of ["one", "two"]) expect(await reader().call({ action: "getDraft", key })).toEqual({ key });
});

it("does not submit after the reader closes during an access check", async () => {
  const first = reader();
  let grant!: (value: SiteReply) => void;
  first.site.mockImplementation(() => new Promise<SiteReply>(resolve => { grant = resolve; }));
  const written = first.write("page:" + key, body);
  await vi.waitFor(() => expect(grant).toBeDefined());
  first.dispose();
  grant(ok);
  expect(await written).toMatchObject({ data: { code: "pending" } });
  expect(first.site).toHaveBeenCalledTimes(1);
  expect(await reader().call({ action: "status", key })).toBe("pending");
});

it("holds later operations behind an uncertain response and preserves order after reload", async () => {
  const page = reader();
  page.site.mockResolvedValue(null);
  await page.write("page:" + key, body);
  await page.write("page:next", body.replace("23", "24"));
  const next = reader();
  await next.resume();
  expect(next.site.mock.calls.flatMap(([input]) => input.write ? [input.write.key] : [])).toEqual(["page:" + key, "page:next"]);
  expect(await next.call({ action: "status", key: "next" })).toBe("synced");
});
