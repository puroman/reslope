import { createHash } from "node:crypto";
import { insertSite } from "./fixtures/stored";
import { afterEach, expect, it, vi } from "vitest";
import { lockAndAdvanceSiteDataPointer, rbacQuery, closeDbForTests } from "@/lib/db";
import { softDeleteSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { DATA_RECEIPT_WINDOW_MS, type DataWriteRequest } from "@/lib/data/store";
import { newDataGenerationKey } from "@/lib/storage";
import { dataStoreFixture, deferred } from "./fixtures/artifact-data-store";

const fixtures: ReturnType<typeof dataStoreFixture>[] = [];
function fixture(options?: Parameters<typeof dataStoreFixture>[0]) {
  const result = dataStoreFixture(options);
  fixtures.push(result);
  return result;
}

afterEach(async () => {
  for (const { store } of fixtures.splice(0)) store.clearCache();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

async function site() {
  const id = createId("site");
  await insertSite({ id, slug: id, title: "Data", kind: "single", editToken: "t", visibility: "private" });
  return id;
}

function set(path: string, value: number, key?: string, callerId = "caller"): DataWriteRequest {
  return {
    writes: [{ action: "set", path, data: { value } }],
    updatedBy: "agent",
    idempotency: key === undefined ? undefined : { callerId, key },
  };
}

it("reads an empty store without touching object storage", async () => {
  const id = await site();
  const { store, storage } = fixture();
  expect(await store.get(id, "docs/one")).toBeNull();
  expect(await store.list(id, "docs")).toEqual({ documents: [], cursor: null });
  expect(await store.query(id, "docs")).toEqual({ documents: [], cursor: null });
  expect(await store.describe(id)).toMatchObject({ generation: 0, collections: [], total_bytes: 0 });
  expect(storage.readDataGeneration).not.toHaveBeenCalled();
  expect(storage.writeDataGeneration).not.toHaveBeenCalled();
  expect(await readSiteDataPointer(rbacQuery, id)).toBeNull();
});

it("restores a committed generation with fresh guards and current receipts", async () => {
  const id = await site();
  const { store, inspect, onCommit } = fixture();
  const old = await store.write(id, set("docs/one", 1, "old"));
  const latest = await store.write(id, set("docs/one", 2, "latest"));
  const removed = await store.write(id, set("docs/two", 3));
  const receipts = (await inspect(id)).receipts;
  const input = { generation: 1, ifGeneration: 3, updatedBy: "agent", canWrite: () => true };
  expect(await store.snapshots(id)).toMatchObject({ generation: 3, snapshots: [{ generation: 3 }, { generation: 2 }, { generation: 1 }] });
  expect(await store.restore(id, input)).toMatchObject({ generation: 4 });
  await expect(store.restore(id, input)).rejects.toMatchObject({ code: "conflict" });
  expect((await inspect(id)).receipts).toEqual(receipts);
  expect(await store.write(id, set("docs/one", 2, "latest"))).toEqual(latest);
  expect(await store.get(id, "docs/two")).toBeNull();
  expect(await store.get(id, "docs/one")).toMatchObject({ data: { value: 1 }, version: 4 });
  for (const { writes: [{ version }] } of [old, latest]) {
    await expect(store.write(id, { writes: [{ action: "delete", path: "docs/one", if_version: version }] }))
      .rejects.toMatchObject({ code: "conflict" });
  }
  expect(onCommit.mock.calls.map(([event]) => event.generation)).toEqual([1, 2, 3, 4]);
  const [deletion] = (await inspect(id)).deletions;
  expect(deletion.path).toBe("docs/two");
  expect(Number(deletion.version)).toBeGreaterThan(removed.writes[0].version);
  const visible = await store.activity(id, path => path === "docs/two");
  expect(visible.updatedAt).toBe(deletion.updated_at);
  const recreated = await store.write(id, set("docs/two", 4));
  expect(recreated.writes[0].version).toBeGreaterThan(Number(deletion.version));
  expect((await inspect(id)).deletions).toEqual([]);
});

it("keeps only current leases when restoring documents", async () => {
  const id = await site();
  const { store } = fixture();
  const acquire = (path: string, holder: string) => store.write(id, {
    acquire: { action: "acquire", path, ttl_ms: 600_000 }, updatedBy: holder,
  });
  await store.write(id, set("docs/kept", 1));
  const source = await acquire("docs/recovered", "former-holder");
  expect(source.acquired).toBe(true);
  expect((await acquire("docs/kept", "live-holder")).acquired).toBe(true);
  const current = await store.write(id, { writes: [{ action: "delete", path: "docs/recovered" }] });
  await store.restore(id, { generation: source.generation, ifGeneration: current.generation, updatedBy: "manager", canWrite: () => true });

  expect((await acquire("docs/kept", "another-holder")).acquired).toBe(false);
  expect((await acquire("docs/kept", "live-holder")).acquired).toBe(true);
  expect((await acquire("docs/recovered", "another-holder")).acquired).toBe(true);
});

it("rejects expired and abandoned generations and verifies the selected object before restoring", async () => {
  const id = await site();
  const { store, storage, objects, onCommit } = fixture();
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now - 31 * 86_400_000);
  await store.write(id, set("docs/one", 1));
  clock.mockReturnValue(now);
  await store.write(id, set("docs/one", 2));
  await store.write(id, set("docs/one", 3));
  vi.stubEnv("RESLOPE_DATA_KEEP_GENERATIONS", "2");
  const orphan = newDataGenerationKey(id, 4);
  await objects.writeDataGeneration(id, orphan, Buffer.from("provisional"));
  const list = await store.snapshots(id);
  expect(list.snapshots.map(row => row.generation)).toEqual([3, 2]);
  const input = { ifGeneration: 3, updatedBy: "agent", canWrite: () => true };
  for (const generation of [1, 3, 4]) {
    await expect(store.restore(id, { ...input, generation })).rejects.toMatchObject({ code: "invalid_argument" });
  }
  const read = objects.readDataGeneration.bind(objects);
  storage.readDataGeneration.mockImplementation((siteId, key) => key.includes("/2-")
    ? Promise.resolve(Buffer.from("corrupt")) : read(siteId, key));
  await expect(store.restore(id, { ...input, generation: 2 })).rejects.toMatchObject({ code: "unavailable" });
  expect(await store.snapshots(id)).toEqual(list);
  expect(onCommit).toHaveBeenCalledTimes(3);
  expect(storage.writeDataGeneration).toHaveBeenCalledTimes(3);
});

it("checks current document limits and applies restore permission to deleted and recovered paths", async () => {
  const id = await site();
  const { store, onCommit } = fixture();
  await store.write(id, { writes: [
    { action: "set", path: "docs/one", data: { value: 1 } },
    { action: "set", path: "docs/saved", data: { value: 2 } },
  ] });
  await store.write(id, { writes: [
    { action: "delete", path: "docs/one" }, { action: "delete", path: "docs/saved" },
    { action: "set", path: "docs/live", data: { value: 3 } },
  ] });
  const input = { generation: 1, ifGeneration: 2, updatedBy: "agent" };
  for (const denied of ["docs/saved", "docs/live"]) {
    await expect(store.restore(id, { ...input, canWrite: path => path !== denied }))
      .rejects.toMatchObject({ code: "invalid_argument" });
  }
  vi.stubEnv("RESLOPE_DATA_MAX_DOCS", "1");
  await expect(store.restore(id, { ...input, canWrite: () => true })).rejects.toMatchObject({ code: "quota_exceeded" });
  expect((await store.snapshots(id)).generation).toBe(2);
  expect((await store.list(id, "docs")).documents.map(doc => doc.path)).toEqual(["docs/live"]);
  expect(onCommit).toHaveBeenCalledTimes(2);
});

it("groups same-tick writes, rolls back a failed batch and reuses a same-group receipt", async () => {
  const id = await site();
  const { store, storage, onCommit } = fixture();
  const first = store.write(id, set("docs/one", 1, "first"));
  const bad = store.write(id, { writes: [
    { action: "set", path: "docs/partial", data: { value: 2 } },
    { action: "update", path: "docs/one", data: { value: 3 }, if_version: 999 },
  ] });
  const replay = store.write(id, set("docs/one", 1, "first"));
  const last = store.write(id, set("docs/two", 2));
  await expect(bad).rejects.toMatchObject({ code: "conflict", currentVersion: 1 });
  expect(await first).toEqual({ generation: 1, writes: [{ path: "docs/one", version: 1 }] });
  expect(await replay).toEqual(await first);
  expect(await last).toEqual({ generation: 1, writes: [{ path: "docs/two", version: 2 }] });
  expect(await store.get(id, "docs/partial")).toBeNull();
  expect(storage.writeDataGeneration).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledExactlyOnceWith({ siteId: id, generation: 1, updatedAt: expect.any(Number) });
});

it("removes a staged snapshot when SQLite commit authorization rejects it", async () => {
  const id = await site();
  const { store, objects, storage, onCommit } = fixture();
  await store.write(id, set("docs/one", 1));
  const before = (await readSiteDataPointer(rbacQuery, id))!;
  onCommit.mockClear();

  const activity = await store.activity(id, () => true);
  const denied = new Error("Data write authority was revoked");
  let stagedKey: string | undefined;
  const authorizeCommit = vi.fn(async () => {
    const staged = (await objects.listDataGenerations(id)).find(({ key }) => key !== before.objectKey);
    expect(staged?.key).toContain("/2-");
    stagedKey = staged?.key;
    throw denied;
  });
  await expect(store.write(id, { ...set("docs/one", 2), authorizeCommit }))
    .rejects.toMatchObject({ code: "unavailable", cause: denied });

  expect(authorizeCommit).toHaveBeenCalledOnce();
  expect(storage.removeDataGeneration).toHaveBeenCalledExactlyOnceWith(id, stagedKey);
  expect((await objects.listDataGenerations(id)).map(({ key }) => key)).toEqual([before.objectKey]);
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(before);
  expect(await store.get(id, "docs/one")).toMatchObject({ data: { value: 1 } });
  expect(await store.activity(id, () => true)).toEqual(activity);
  expect(onCommit).not.toHaveBeenCalled();
});

it("refuses only the writers in a group who lost access, and saves the others", async () => {
  const id = await site(), { store, objects, onCommit } = fixture(), denied = new Error("Signed out");
  await store.write(id, set("docs/one", 1));
  onCommit.mockClear();
  const refuse = async () => { throw denied; }, allow = vi.fn(async () => {});
  const answers = await Promise.allSettled([
    store.write(id, { ...set("docs/late", 1), authorizeCommit: refuse }), store.write(id, { ...set("docs/two", 2), authorizeCommit: allow }),
    store.write(id, { ...set("docs/later", 1), authorizeCommit: refuse }), store.write(id, set("docs/three", 3)),
  ]);
  expect(answers).toMatchObject([
    { status: "rejected", reason: { code: "unavailable", cause: denied } }, { status: "fulfilled", value: { generation: 2 } },
    { status: "rejected", reason: { code: "unavailable", cause: denied } }, { status: "fulfilled", value: { generation: 2 } },
  ]);
  expect(allow).toHaveBeenCalledTimes(2);
  expect((await store.list(id, "docs")).documents.map(({ path }) => path).sort()).toEqual(["docs/one", "docs/three", "docs/two"]);
  expect(onCommit).toHaveBeenCalledOnce();
  expect((await objects.listDataGenerations(id)).filter(({ key }) => key.includes("/2-"))).toHaveLength(1);
});

it("refetches after a pointer change and delays notification until commit", async () => {
  const id = await site();
  const first = fixture();
  const second = fixture();
  await first.store.write(id, set("docs/one", 1));
  expect(await second.store.get(id, "docs/one")).toMatchObject({ data: { value: 1 } });

  const hooks = dataStoreFixture({
    pointer: {
      rbacQuery,
      lockAndAdvanceSiteDataPointer: (siteId, upload) => lockAndAdvanceSiteDataPointer(siteId, async (current, generation) => {
        const candidate = await upload(current, generation);
        expect(hooks.onCommit).not.toHaveBeenCalled();
        expect(await first.objects.listDataGenerations(id)).toHaveLength(2);
        return candidate;
      }),
    },
  });
  fixtures.push(hooks);
  expect(await hooks.store.write(id, set("docs/one", 2))).toMatchObject({ generation: 2 });
  expect(await second.store.get(id, "docs/one")).toMatchObject({ data: { value: 2 } });
  expect(second.storage.readDataGeneration.mock.calls.map(([, key]) => key.split("/").at(-1)?.split("-")[0])).toEqual(["1", "2"]);
  expect(hooks.onCommit).toHaveBeenCalledTimes(1);
});

it("rolls back on upload and pointer failure and safely retries either", async () => {
  const id = await site();
  const base = fixture();
  await base.store.write(id, set("docs/one", 1));
  const initial = await readSiteDataPointer(rbacQuery, id);
  const request = set("docs/one", 2, "retry");
  base.onCommit.mockClear();
  base.storage.writeDataGeneration.mockRejectedValueOnce(new Error("object storage unavailable"));
  const writes = [base.store.write(id, request), base.store.write(id, set("docs/two", 3))];
  expect(await Promise.allSettled(writes)).toEqual(
    writes.map(() => ({ status: "rejected", reason: expect.objectContaining({ code: "unavailable" }) })),
  );
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(initial);
  expect(await base.store.get(id, "docs/two")).toBeNull();
  expect(await base.store.get(id, "docs/one")).toMatchObject({ data: { value: 1 } });
  expect(base.onCommit).not.toHaveBeenCalled();

  const rollback = dataStoreFixture({
    pointer: {
      rbacQuery,
      lockAndAdvanceSiteDataPointer: (siteId, upload) => lockAndAdvanceSiteDataPointer(siteId, async (current, generation) => {
        await upload(current, generation);
        throw new Error("lost pointer transaction");
      }),
    },
  });
  fixtures.push(rollback);
  await expect(rollback.store.write(id, request)).rejects.toMatchObject({ code: "unavailable" });
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(initial);
  expect(rollback.onCommit).not.toHaveBeenCalled();
  expect(await base.objects.listDataGenerations(id)).toHaveLength(2);

  const committed = await base.store.write(id, request);
  expect(committed).toEqual({ generation: 2, writes: [{ path: "docs/one", version: 2 }] });
  expect(await base.objects.listDataGenerations(id)).toHaveLength(3);
  const snapshot = await base.inspect(id);
  expect(snapshot.metadata.history).toEqual([initial]);
  expect(snapshot.metadata.identity).toMatchObject({ siteId: id, generation: 2 });
});

it("replays a committed receipt through another store after an ambiguous acknowledgement", async () => {
  const id = await site();
  const lost = dataStoreFixture({
    pointer: {
      rbacQuery,
      async lockAndAdvanceSiteDataPointer(siteId, upload) {
        await lockAndAdvanceSiteDataPointer(siteId, upload);
        throw new Error("commit acknowledgement lost");
      },
    },
  });
  fixtures.push(lost);
  const peer = fixture();
  const request = set("docs/one", 1, "idem");
  await expect(lost.store.write(id, request)).rejects.toMatchObject({ code: "unavailable" });
  expect(lost.onCommit).not.toHaveBeenCalled();
  expect(await peer.store.write(id, set("docs/two", 2))).toMatchObject({ generation: 2 });
  expect(await peer.store.write(id, request)).toEqual({ generation: 1, writes: [{ path: "docs/one", version: 1 }] });
  await expect(peer.store.write(id, set("docs/one", 3, "idem"))).rejects.toMatchObject({ code: "invalid_argument" });
  expect(await peer.store.get(id, "docs/one")).toMatchObject({ version: 1, data: { value: 1 } });
  expect(peer.storage.writeDataGeneration).toHaveBeenCalledTimes(1);
  expect(await peer.store.write(id, set("docs/one", 3, "idem", "other"))).toMatchObject({ generation: 3 });
});

it.each(["missing", "truncated", "digest", "not sqlite", "corrupt sqlite", "site", "generation", "key"] as const)(
  "fails closed on a %s committed object even with an older cache",
  async (fault) => {
    const id = await site();
    const other = await site();
    const a = fixture();
    const b = fixture();
    await a.store.write(id, set("docs/one", 1));
    expect(await b.store.get(id, "docs/one")).toMatchObject({ data: { value: 1 } });
    await a.store.write(other, set("docs/one", 3));
    const prior = await readSiteDataPointer(rbacQuery, id);
    const foreign = await readSiteDataPointer(rbacQuery, other);
    const original = Buffer.from((await a.objects.readDataGeneration(id, prior!.objectKey))!);
    const generation = fault === "site" || fault === "key" ? 1 : 2;
    const objectKey = newDataGenerationKey(id, generation);
    const corrupt = Buffer.from(original);
    corrupt[4096] = 255; // Invalid b-tree page type, with the SQLite header intact.
    const contents = fault === "truncated" ? original.subarray(0, original.length - 1)
      : fault === "not sqlite" ? Buffer.alloc(original.length)
      : fault === "corrupt sqlite" ? corrupt
      : fault === "site" ? (await a.objects.readDataGeneration(other, foreign!.objectKey))!
      : original;
    if (fault !== "missing") await a.objects.writeDataGeneration(id, objectKey, contents);
    const sha256 = fault === "digest" ? "0".repeat(64) : createHash("sha256").update(contents).digest("hex");
    await rbacQuery("UPDATE site_data SET generation=$5, object_key=$2, sha256=$3, byte_size=$4 WHERE site_id=$1",
      [id, objectKey, sha256, fault === "truncated" ? original.length : contents.byteLength, generation]);
    const broken = await readSiteDataPointer(rbacQuery, id);
    b.storage.readDataGeneration.mockClear();
    await expect(b.store.get(id, "docs/one")).rejects.toMatchObject({ code: "unavailable" });
    expect(b.storage.readDataGeneration).toHaveBeenCalledTimes(fault === "missing" ? 3 : 1);
    await expect(b.store.write(id, set("docs/two", 4))).rejects.toMatchObject({ code: "unavailable" });
    expect(b.storage.writeDataGeneration).not.toHaveBeenCalled();
    expect(await readSiteDataPointer(rbacQuery, id)).toEqual(broken);
  },
);

it("retries a transiently missing committed object and reopens after eviction", async () => {
  const one = await site();
  const two = await site();
  const writer = fixture();
  await writer.store.write(one, set("docs/one", 1));
  await writer.store.write(two, set("docs/one", 2));
  vi.stubEnv("RESLOPE_DATA_CACHE_BYTES", String((await readSiteDataPointer(rbacQuery, one))!.byteSize));
  const reader = fixture();
  reader.storage.readDataGeneration.mockResolvedValueOnce(null);
  expect(await reader.store.get(one, "docs/one")).toMatchObject({ data: { value: 1 } });
  expect(await reader.store.get(one, "docs/one")).toMatchObject({ data: { value: 1 } });
  expect(reader.storage.readDataGeneration).toHaveBeenCalledTimes(2);
  expect(await reader.store.get(two, "docs/one")).toMatchObject({ data: { value: 2 } });
  expect(await reader.store.get(one, "docs/one")).toMatchObject({ data: { value: 1 } });
  expect(reader.storage.readDataGeneration).toHaveBeenCalledTimes(4);
  reader.store.clearCache();
  expect(await reader.store.get(one, "docs/one")).toMatchObject({ data: { value: 1 } });
  expect(reader.storage.readDataGeneration).toHaveBeenCalledTimes(5);
});

it("preserves typed query and cursor behavior across independently constructed stores", async () => {
  const id = await site();
  const a = fixture({ cursorKey: undefined });
  const b = fixture({ cursorKey: undefined });
  await a.store.write(id, { writes: [
    { action: "set", path: "docs/a", data: { rank: 100 } },
    { action: "set", path: "docs/b", data: { rank: "99" } },
    { action: "set", path: "docs/c", data: { rank: 98 } },
    { action: "set", path: "docs/d", data: { rank: 97 } },
  ] });
  const query = { where: [{ field: "rank", op: ">=", value: 97 }], order_by: { field: "rank", direction: "desc" }, limit: 1 } as const;
  const context = { cursorScope: "viewer", canRead: (path: string) => path !== "docs/c" };
  const page = await a.store.query(id, "docs", query, context);
  expect(page.documents.map(doc => doc.path)).toEqual(["docs/a"]);
  const next = await b.store.query(id, "docs", { ...query, cursor: page.cursor! }, context);
  expect(next.documents.map(doc => doc.path)).toEqual(["docs/d"]);
  expect(next.cursor).toBeNull();
});

it("does not accept writes or replay receipts after artifact deletion", async () => {
  const id = await site();
  const { store, onCommit } = fixture();
  const request = set("docs/one", 1, "same");
  await store.write(id, request);
  expect(await store.get(id, "docs/one")).not.toBeNull();
  await softDeleteSite(id);
  expect(await store.get(id, "docs/one")).toBeNull();
  await expect(store.write(id, request)).rejects.toMatchObject({ code: "unavailable" });
  expect(onCommit).toHaveBeenCalledTimes(1);
});

it("groups requests arriving during an upload into the next snapshot", async () => {
  const id = await site();
  const { objects, storage, store } = fixture();
  const started = deferred();
  const release = deferred();
  storage.writeDataGeneration.mockImplementationOnce(async (...args) => {
    started.resolve();
    await release.promise;
    await objects.writeDataGeneration(...args);
  });
  const first = store.write(id, set("docs/one", 1));
  await Promise.race([started.promise, first]);
  const second = store.write(id, set("docs/two", 2));
  const third = store.write(id, set("docs/three", 3));
  release.resolve();
  expect((await Promise.all([first, second, third])).map(result => result.generation)).toEqual([1, 2, 2]);
  expect(storage.writeDataGeneration).toHaveBeenCalledTimes(2);
});

it("counts receipt and metadata pages toward quota and isolates an oversized request", async () => {
  const id = await site();
  const { store, storage, inspect } = fixture();
  vi.stubEnv("RESLOPE_DATA_MAX_BYTES", "1");
  await expect(store.write(id, set("docs/one", 1))).rejects.toMatchObject({ code: "quota_exceeded" });
  vi.stubEnv("RESLOPE_DATA_MAX_BYTES", String(3 * 4096));
  expect(await store.describe(id)).toMatchObject({ total_bytes: 0, limits: { max_bytes: 3 * 4096 } });
  await expect(store.write(id, set("docs/one", 1))).rejects.toMatchObject({ code: "quota_exceeded" });
  expect(storage.writeDataGeneration).not.toHaveBeenCalled();
  expect(await readSiteDataPointer(rbacQuery, id)).toBeNull();

  vi.stubEnv("RESLOPE_DATA_MAX_BYTES", String(4 * 4096));
  const large = store.write(id, { writes: [{ action: "set", path: "docs/large", data: { value: "a".repeat(32 * 1024) } }] });
  const small = store.write(id, set("docs/one", 1, "small"));
  await expect(large).rejects.toMatchObject({ code: "quota_exceeded" });
  expect(await small).toEqual({ generation: 1, writes: [{ path: "docs/one", version: 1 }] });
  expect(await store.get(id, "docs/large")).toBeNull();
  const snapshot = await inspect(id);
  expect(snapshot.bytes.byteLength).toBe(4 * 4096);
  expect(snapshot.receipts).toHaveLength(1);
});

it("canonicalizes write bodies and atomically prunes expired receipts", async () => {
  const id = await site();
  const { store, storage, inspect } = fixture();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  const request: DataWriteRequest = {
    writes: [{ action: "set", path: "docs/one", data: { a: 1, b: 2 } }],
    idempotency: { callerId: "caller", key: "key" },
  };
  const reorder: DataWriteRequest = {
    ...request, writes: [{ action: "set", path: "docs/one", data: { b: 2, a: 1 } }],
  };
  const commit = await store.write(id, request);
  expect(await store.write(id, reorder)).toEqual(commit);
  expect(storage.writeDataGeneration).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(Date.now() + DATA_RECEIPT_WINDOW_MS);
  expect(await store.write(id, { ...reorder, writes: [{ action: "set", path: "docs/one", data: { a: 3 } }] }))
    .toEqual({ generation: 2, writes: [{ path: "docs/one", version: 2 }] });
  const snapshot = await inspect(id);
  expect(snapshot.receipts).toHaveLength(1);
  expect(await store.get(id, "docs/one")).toMatchObject({ data: { a: 3 } });
});

it("reopens snapshots larger than the cache without retaining them", async () => {
  const id = await site();
  const { store, storage } = fixture();
  await store.write(id, set("docs/one", 1));
  vi.stubEnv("RESLOPE_DATA_CACHE_BYTES", "1");
  expect(await store.get(id, "docs/one")).not.toBeNull();
  expect(await store.get(id, "docs/one")).not.toBeNull();
  expect(storage.readDataGeneration).toHaveBeenCalledTimes(2);
});

it("reuses expired receipt pages for a document write at the byte limit", async () => {
  const id = await site();
  const { store, inspect } = fixture();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  await Promise.all(Array.from({ length: 150 }, (_, index) =>
    store.write(id, set("docs/one", index, String(index)))));
  const original = await readSiteDataPointer(rbacQuery, id);
  expect(original?.generation).toBe(1);
  vi.stubEnv("RESLOPE_DATA_MAX_BYTES", String(original!.byteSize));
  const update: DataWriteRequest = {
    writes: [{ action: "update", path: "docs/one", data: { value: "x".repeat(8000) } }],
  };

  await expect(store.write(id, update)).rejects.toMatchObject({ code: "quota_exceeded" });
  clock.mockReturnValue(Date.now() + DATA_RECEIPT_WINDOW_MS);
  const oversized: DataWriteRequest = {
    writes: [{ action: "set", path: "docs/large", data: { value: "x".repeat(original!.byteSize) } }],
  };
  await expect(store.write(id, oversized)).rejects.toMatchObject({ code: "quota_exceeded" });
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(original);
  expect((await inspect(id)).receipts).toHaveLength(150);

  expect(await store.write(id, update)).toMatchObject({ generation: 2 });
  expect((await readSiteDataPointer(rbacQuery, id))!.byteSize).toBeLessThanOrEqual(original!.byteSize);
  expect((await inspect(id)).receipts).toHaveLength(0);
});

it("rejects empty writes without consuming a snapshot or emitting an event", async () => {
  const id = await site();
  const { store, storage, onCommit } = fixture();
  const empty = { writes: [], idempotency: { callerId: "caller", key: "empty" } };
  await expect(store.write(id, empty)).rejects.toMatchObject({ code: "invalid_argument" });
  expect(await readSiteDataPointer(rbacQuery, id)).toBeNull();
  expect(storage.writeDataGeneration).not.toHaveBeenCalled();
  expect(onCommit).not.toHaveBeenCalled();

  await store.write(id, set("docs/one", 1));
  const committed = await readSiteDataPointer(rbacQuery, id);
  await expect(store.write(id, empty)).rejects.toMatchObject({ code: "invalid_argument" });
  expect(await readSiteDataPointer(rbacQuery, id)).toEqual(committed);
  expect(storage.writeDataGeneration).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenCalledTimes(1);
});

it("a legacy writer cannot edit an approved source or restore a withdrawn score", async () => {
  const id = await site(), { store, inspect } = fixture();
  const source = "data/users/player/private/activities/run", path = "scores/player/activities/run";
  await store.write(id, set(source, 1));
  const auth = { updatedBy: "player", authorizeCommit: async () => {} };
  await store.changePersonal(id, { ...auth, ifGeneration: 1, change: { action: "share", source, path, data: { minutes: 25 } } });
  await inspect(id, db => {
    expect(() => db.exec("UPDATE docs SET body='{}' WHERE collection='data/users/player/private/activities'")).toThrow(/compatible server/);
    expect(() => db.exec("DELETE FROM docs")).toThrow(/compatible server/);
  });
  await store.changePersonal(id, { ...auth, ifGeneration: 2, change: { action: "withdraw", path } });
  await inspect(id, db => {
    // The old restore path flushes docs and re-inserts each row in a transaction.
    db.exec("BEGIN IMMEDIATE; DELETE FROM docs");
    expect(() => db.exec(`INSERT INTO docs (collection,id,body,version,created_at,updated_at)
      VALUES ('scores/player/activities','run','{}',5,1,1)`)).toThrow(/compatible server/);
    db.exec("ROLLBACK");
  });
  await store.write(id, set(source, 2));
  expect(await store.get(id, path)).toBeNull();
});
