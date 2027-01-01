import { expect, it } from "vitest";
import { capabilityRequest, openEnvelope, readRequest, retryDelay, writeError, writeRequest, writeResult, type SiteReply } from "../packages/artifact-host/src/artifact-runtime/messages";
import { dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";

const { protocol, schemaVersion } = dataRuntimeProtocol;
const rpc = { jsonrpc: "2.0", method: "db.get" };
const envelope = { protocol, schemaVersion, channelId: "a".repeat(32), rpc };
const reply = (status: number, data?: unknown): SiteReply => ({ status, data, dbDisabled: false, retryDelay: 0, writeBinding: null });

it("opens only complete envelopes of this protocol", () => {
  expect(openEnvelope(envelope)).toEqual({ rpc, channelId: envelope.channelId });
  for (const change of [{ protocol: "other" }, { schemaVersion: 2 }, { channelId: "A".repeat(32) }, { slug: "site" },
    { rpc: { ...rpc, jsonrpc: "1.0" } }, { rpc: { ...rpc, versionId: "other" } }, { rpc: [rpc] }]) {
    expect(openEnvelope({ ...envelope, ...change })).toBeUndefined();
  }
});

it("answers a capability request only with this reader's binding", () => {
  const use = (params: unknown, id: unknown = 1) => capabilityRequest({ method: "runtime.use", id, params }, "mine");
  expect(use({ name: "db", readerBinding: "mine" })).toEqual({ id: 1, name: "db" });
  expect(use({ name: "db", readerBinding: "other" })).toBeUndefined();
  expect(use({ name: "db", readerBinding: "mine", slug: "site" })).toBeUndefined();
  expect(use({ name: "assets", readerBinding: "mine" })).toBeUndefined();
  for (const id of [0, 1.5, "1", undefined]) expect(use({ name: "db", readerBinding: "mine" }, id ?? null)).toBeUndefined();
});

it("passes on reads and writes without anything that widens them", () => {
  expect(readRequest({ action: "get", path: "scores/one" })).toMatchObject({ body: '{"action":"get","path":"scores/one"}' });
  for (const extra of [{ as_level: "owner" }, { cursor: "next" }, { version_id: "other" }]) {
    expect(readRequest({ action: "get", path: "scores/one", ...extra })).toBeUndefined();
    expect(readRequest({ action: "list", path: "scores", ...extra })).toBeUndefined();
    expect(readRequest({ action: "query", path: "scores", ...extra })).toBeUndefined();
  }
  expect(readRequest({ action: "profiles", path: "scores" })).toBeUndefined();
  expect(readRequest({ action: "get", path: "scores/../one" })).toBeUndefined();
  expect(readRequest({ action: "query", path: "scores", where: Array(10).fill({ field: "a", op: "==", value: "x".repeat(2 ** 20) }) })).toBeUndefined();

  expect(writeRequest({ action: "acquire", path: "locks/one" })).toMatchObject({ targets: [{ path: "locks/one", collection: "locks" }] });
  expect(writeRequest({ action: "set", path: "scores/one", data: {}, if_version: 0 })).toMatchObject({ error: { data: { code: "invalid_argument" } } });
  expect(writeRequest({ action: "set", path: "scores/one", data: "text" })).toMatchObject({ error: { data: { code: "invalid_argument" } } });
  expect(writeRequest({ action: "set", path: "scores/one", data: { text: "x".repeat(2 ** 21) } })).toMatchObject({ error: { data: { code: "quota_exceeded" } } });
});

it("separates the retry key and confirms all batch targets in order", () => {
  const writes = [{ action: "set", path: "runs/a", data: {} }, { action: "delete", path: "drafts/a", if_version: 5 }];
  const batch = { action: "batch", writes };
  const targets = [{ path: "runs/a", collection: "runs" }, { path: "drafts/a", collection: "drafts" }];
  const request = writeRequest({ ...batch, operationKey: "save-42" });
  expect(request).toMatchObject({ action: "batch", targets, operationKey: "page:save-42" });
  expect(JSON.parse(request.body!)).toEqual(batch);
  for (const extra of [{ as_level: "owner" }, { operationKey: "nested" }, { action: "acquire" }, { action: "str_replace" }, { path: "../bad" }]) {
    expect(writeRequest({ ...batch, writes: [writes[0], { ...writes[1], ...extra }] }).error).toBeDefined();
  }
  for (const operationKey of ["", "bad key", "key\n", "a".repeat(129), 1]) {
    expect(writeRequest({ ...batch, operationKey }).error).toBeDefined();
  }
  const confirm = (writes: unknown[]) => writeResult("batch", targets, reply(200, { generation: 2, writes }));
  expect(confirm(targets)).toBe(true);
  expect(confirm(targets.slice(0, 1))).toBeUndefined();
  expect(confirm([...targets].reverse())).toBeUndefined();
});

it("confirms a write only from an answer about that write", () => {
  const one = [{ path: "scores/one", collection: "scores" }];
  const written = { generation: 2, writes: [{ path: "scores/one" }] };
  expect(writeResult("set", one, reply(200, written))).toBe(true);
  expect(writeResult("acquire", one, reply(200, { ...written, acquired: true }))).toEqual({ acquired: true });
  expect(writeResult("acquire", one, reply(200, { generation: 2, writes: [], acquired: false }))).toEqual({ acquired: false });
  for (const data of [null, {}, { ...written, writes: [] }, { ...written, generation: 0 }, { ...written, acquired: false }]) {
    expect(writeResult("set", one, reply(200, data))).toBeUndefined();
  }
  expect(writeResult("set", [{ path: "scores/two", collection: "scores" }], reply(200, written))).toBeUndefined();
  expect(writeResult("acquire", one, reply(200, written))).toBeUndefined();
  expect(writeResult("set", one, reply(503, written))).toBeUndefined();
  expect(writeResult("set", one, null)).toBeUndefined();
});

it("asks for a new write grant only when the server says the session changed", () => {
  expect(writeError(reply(403, { code: "not_granted", refresh_binding: true })).data).toEqual({ code: "not_granted", refreshBinding: true });
  expect(writeError(reply(403, { code: "other", refresh_binding: true })).data).toEqual({ code: "not_granted" });
  expect([400, 401, 404, 409, 413, 429, 500].map(status => writeError(reply(status)).data?.code)).toEqual([
    "invalid_argument", "not_granted", "not_granted", "conflict", "quota_exceeded", "resource_exhausted", "unavailable",
  ]);
  expect(writeError(null).data?.code).toBe("unavailable");
});

it("reads both forms of Retry-After", () => {
  const now = Date.UTC(2026, 0, 1);
  expect(retryDelay("3", now)).toBe(3000);
  expect(retryDelay(new Date(now + 5000).toUTCString(), now)).toBe(5000);
  for (const value of [undefined, "", "soon", new Date(now - 5000).toUTCString()]) expect(retryDelay(value, now)).toBe(0);
  expect(retryDelay("9".repeat(12), now)).toBeLessThan(2 ** 31);
});
