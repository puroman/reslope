import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DOCUMENT_BYTES } from "@reslope/contracts/artifact-data";
import { DocumentEngine, prepareDocumentAcquire, type DocumentWrite } from "@/lib/data/engine";

let directory: string;
let file: string;
let engine: DocumentEngine;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "artifact-docs-"));
  file = join(directory, "data.sqlite");
  engine = new DocumentEngine(file);
});

afterEach(() => {
  engine.close();
  rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("SQLite document engine", () => {
  it.each([
    [undefined, 30_000],
    [-1, 1_000],
    [3_600_000, 600_000],
  ])("uses a lease TTL of %s ms for exactly %s ms after clamping", (ttl_ms, duration) => {
    const start = 1_000_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const path = "rows/lease";
    const acquire = (holder: string, data?: unknown) => engine.applyPreparedAcquire(
      prepareDocumentAcquire({ action: "acquire", path, ttl_ms, data }), { updatedBy: holder },
    );
    expect(acquire("u_first", { nested: { keep: 1 } })).toEqual({ path, version: 1 });
    clock.mockReturnValue(start + duration - 1);
    expect(acquire("u_second", { busy: true })).toBeNull();
    expect(engine.get(path)).toMatchObject({ version: 1, data: { nested: { keep: 1 } } });
    clock.mockReturnValue(start + duration);
    expect(acquire("u_second", { nested: { added: 2 } })).toEqual({ path, version: 2 });
    expect(engine.get(path)).toMatchObject({ version: 2, data: { nested: { keep: 1, added: 2 } } });
    expect(engine.get(path)).not.toHaveProperty("lease_holder");
    expect(engine.get(path)).not.toHaveProperty("lease_until");
  });

  it("rolls back a failed grant and drops the lease when deleting the document", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const path = "rows/lease";
    engine.set(path, { original: "x".repeat(MAX_DOCUMENT_BYTES / 2) });
    const acquire = (holder: string, data?: unknown) => engine.applyPreparedAcquire(
      prepareDocumentAcquire({ action: "acquire", path, data }), { updatedBy: holder },
    );
    expect(() => acquire("u_failed", { large: "x".repeat(MAX_DOCUMENT_BYTES / 2) }))
      .toThrow(expect.objectContaining({ code: "quota_exceeded" }));
    expect(acquire("u_first")).toEqual({ path, version: 2 });
    engine.set(path, { ordinary: true }, { if_version: 2 });
    expect(acquire("u_second")).toBeNull();
    const deleted = engine.delete(path, { if_version: 3 });
    expect(acquire("u_second")?.version).toBeGreaterThan(deleted.version);
    expect(engine.get(path)?.data).toEqual({});
  });

  it("keeps documents by exact path and preserves creation metadata across writes", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(100);
    const path = "Polls/spring~v2:@+1";
    expect(engine.get(path)).toBeNull();
    expect(engine.set(path, { before: "O'Reilly" }, { updatedBy: "agent" })).toEqual({
      path,
      version: 1,
    });
    expect(engine.get(path)).toEqual({
      path,
      data: { before: "O'Reilly" },
      version: 1,
      created_at: 100,
      updated_at: 100,
      updated_by: "agent",
    });
    expect(engine.get(path.toLowerCase())).toBeNull();

    now.mockReturnValue(200);
    expect(engine.set(path, { after: true }, { if_version: 1, updatedBy: "u_editor" }).version).toBe(2);
    expect(engine.get(path)).toEqual({
      path,
      data: { after: true },
      version: 2,
      created_at: 100,
      updated_at: 200,
      updated_by: "u_editor",
    });
  });

  it("deep-merges objects, replaces arrays and scalars, and recognizes only exact field markers", () => {
    const marker = { __delete__: true };
    engine.set("rows/one", {
      nested: { keep: 1, remove: 2, literalNull: 3 },
      list: [1, 2],
      scalar: 3,
      object: { removedByReplacement: true },
      marker,
    });
    engine.update("rows/one", {
      nested: { remove: marker, literalNull: null },
      list: [marker],
      scalar: { markMissing: marker, new: true },
      object: 7,
      optional: { remove: marker },
      keepLiteral: { __delete__: true, extra: true },
      keepFalse: { __delete__: false },
    });
    expect(engine.get("rows/one")?.data).toEqual({
      nested: { keep: 1, literalNull: null },
      list: [marker],
      scalar: { new: true },
      object: 7,
      marker,
      optional: {},
      keepLiteral: { __delete__: true, extra: true },
      keepFalse: { __delete__: false },
    });
    engine.update("rows/one", { __delete__: true, marker });
    expect(engine.get("rows/one")?.data).toMatchObject({ __delete__: true });
    expect(engine.get("rows/one")?.data).not.toHaveProperty("marker");
  });

  it("preserves ordinary JSON keys even when they coincide with JavaScript internals", () => {
    const body = JSON.parse('{"__proto__":{"keep":1},"constructor":{"name":"row"},"toString":"x","toJSON":"x","":"x"}');
    engine.set("rows/special", body);
    expect(engine.get("rows/special")?.data).toEqual(body);
    engine.update("rows/special", JSON.parse('{"__proto__":{"added":2},"constructor":{"name":{"__delete__":true}}}'));
    engine.str_replace("rows/special", { field: "", old: "x", new: "empty key" });
    const updated = engine.get("rows/special")?.data;
    expect(Object.getPrototypeOf(updated)).toBe(Object.prototype);
    expect(Object.hasOwn(updated!, "__proto__")).toBe(true);
    expect(updated).toEqual(JSON.parse(
      '{"__proto__":{"keep":1,"added":2},"constructor":{},"toString":"x","toJSON":"x","":"empty key"}',
    ));
    expect({}).not.toHaveProperty("added");
  });

  it("replaces one literal substring in an own top-level string field", () => {
    engine.set("rows/text", { "a.b": "x .*$ y", nested: { b: "x" }, repeated: "aaa", count: 1 });
    const path = "rows/text";
    expect(engine.str_replace(path, { field: "a.b", old: ".*$", new: "$&$1" }).version).toBe(2);
    expect(engine.get(path)?.data["a.b"]).toBe("x $&$1 y");
    for (const replacement of [
      { field: "repeated", old: "aa", new: "b" },
      { field: "a.b", old: "missing", new: "b" },
      { field: "a.b", old: "", new: "b" },
      { field: "nested.b", old: "x", new: "b" },
      { field: "count", old: "1", new: "b" },
      { field: "constructor", old: "x", new: "b" },
    ]) {
      expect(() => engine.str_replace(path, replacement)).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    }
    expect(engine.get(path)?.version).toBe(2);
    engine.str_replace(path, { field: "a.b", old: "$&$1", new: "" });
    expect(engine.get(path)?.data["a.b"]).toBe("x  y");
  });

  it("rejects stale guards after writes and after delete and recreate, across connections", () => {
    const path = "days/today";
    const first = engine.set(path, { ok: true });
    engine.set("days/today/items/one", { ok: true });
    const second = engine.update(path, { later: true }, { if_version: first.version });
    expect(second.version).toBe(first.version + 1);
    expect(() => engine.delete(path, { if_version: first.version })).toThrow(expect.objectContaining({
      code: "conflict",
      currentVersion: second.version,
    }));
    expect(engine.get(path)?.version).toBe(second.version);
    const deleted = engine.delete(path, { if_version: second.version });
    expect(deleted.version).toBe(second.version + 1);
    expect(engine.get(path)).toBeNull();
    expect(engine.get("days/today/items/one")).not.toBeNull();
    expect(() => engine.set(path, {}, { if_version: second.version })).toThrow(expect.objectContaining({
      code: "conflict",
      currentVersion: null,
    }));

    const secondConnection = new DocumentEngine(file);
    try {
      const recreated = secondConnection.set(path, { recreated: true });
      expect(recreated.version).toBeGreaterThan(deleted.version);
      expect(() => engine.update(path, { stale: true }, { if_version: second.version })).toThrow(
        expect.objectContaining({ code: "conflict", currentVersion: recreated.version }),
      );
      expect(engine.get(path)?.data).toEqual({ recreated: true });
    } finally {
      secondConnection.close();
    }
  });

  it("reports malformed requests and updates/deletes/replacements targeting missing documents", () => {
    for (const action of [
      () => engine.get("rows"),
      () => engine.set("../one", {}),
      () => engine.set("rows/one", undefined),
      () => engine.set("rows/one", {}, { if_version: 0 }),
      () => engine.update("rows/missing", {}),
      () => engine.delete("rows/missing"),
      () => engine.str_replace("rows/missing", { field: "text", old: "x", new: "" }),
      () => engine.str_replace("rows/one", { field: "text", old: "x" } as never),
      () => engine.batch([null as never]),
      () => engine.batch(new Array<DocumentWrite>(1)),
      () => engine.batch([{ action: "unknown", path: "rows/one" } as never]),
    ]) {
      expect(action).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    }
    const get = vi.fn(() => { throw new Error("unexpected getter call"); });
    expect(() => engine.set("rows/one", Object.defineProperty({}, "text", { get, enumerable: true }))).toThrow(
      expect.objectContaining({ code: "invalid_argument" }),
    );
    expect(get).not.toHaveBeenCalled();
    expect(engine.get("rows/one")).toBeNull();
  });

  it("checks the resulting document size after merge and replacement", () => {
    const path = "rows/large";
    const saved = engine.set(path, { text: "x" + "a".repeat(MAX_DOCUMENT_BYTES - 12) });
    expect(() => engine.update(path, { other: "new" })).toThrow(expect.objectContaining({ code: "quota_exceeded" }));
    expect(() => engine.str_replace(path, { field: "text", old: "x", new: "é".repeat(8) }))
      .toThrow(expect.objectContaining({ code: "quota_exceeded" }));
    expect(engine.get(path)?.version).toBe(saved.version);
  });

  it("accepts a large replacement when the resulting document fits", () => {
    const path = "rows/large";
    const original = "x".repeat(MAX_DOCUMENT_BYTES - 11);
    const replacement = "é".repeat(100_000);
    engine.set(path, { text: original });
    engine.str_replace(path, { field: "text", old: original, new: replacement });
    expect(engine.get(path)?.data.text).toBe(replacement);
  });

  it("applies batches in order and rolls back changes and versions when a later guard fails", () => {
    const path = "rows/one";
    expect(engine.batch([
      { action: "set", path, data: { text: "before" } },
      { action: "str_replace", path, data: { field: "text", old: "before", new: "after" }, if_version: 1 },
      { action: "update", path, data: { added: true }, if_version: 2 },
    ], { updatedBy: "agent" })).toEqual([
      { path, version: 1 },
      { path, version: 2 },
      { path, version: 3 },
    ]);
    expect(engine.get(path)).toMatchObject({ data: { text: "after", added: true }, updated_by: "agent" });
    const before = engine.get(path);
    expect(() => engine.batch([
      { action: "delete", path, if_version: 3 },
      { action: "set", path, data: { different: true } },
      { action: "update", path, data: { stale: true }, if_version: 3 },
    ])).toThrow(expect.objectContaining({ code: "conflict", currentVersion: 3 }));
    expect(engine.get(path)).toEqual(before);
    expect(engine.set("rows/two", {}).version).toBe(4);
  });

  it("accepts 50 writes and rejects 51 before changing any state", () => {
    const writes = Array.from({ length: 51 }, (_, index): DocumentWrite => ({
      action: "set", path: `rows/${index}`, data: {},
    }));
    expect(() => engine.batch(writes)).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    expect(engine.batch([])).toEqual([]);
    expect(engine.get("rows/0")).toBeNull();
    expect(engine.batch(writes.slice(0, 50))).toHaveLength(50);
  });

  it("counts the complete compact batch in UTF-8 and accepts exactly 1 MiB", () => {
    const writes = Array.from({ length: 5 }, (_, index) => ({
      action: "set" as const, path: `rows/${index}`, data: { text: "é".repeat(100_000) },
    }));
    const size = Buffer.byteLength(JSON.stringify(writes));
    writes[0].data.text += "x".repeat(1024 * 1024 - size);
    expect(Buffer.byteLength(JSON.stringify(writes))).toBe(1024 * 1024);
    writes[0].data.text += "x";
    expect(() => engine.batch(writes)).toThrow(expect.objectContaining({ code: "invalid_argument" }));
    expect(engine.get("rows/0")).toBeNull();
    writes[0].data.text = writes[0].data.text.slice(0, -1);
    expect(engine.batch(writes)).toHaveLength(5);
  });

  it("allows recovery after configured quotas are lowered without increasing excess usage", () => {
    engine.set("rows/a", { text: "a" });
    engine.set("rows/b", { text: "b" });
    engine.set("rows/c", { text: "c" });
    engine.close();
    engine = new DocumentEngine(file, { maxDocuments: 1, maxBytes: 1024 });
    expect(() => engine.set("rows/d", {})).toThrow(expect.objectContaining({ code: "quota_exceeded" }));
    expect(() => engine.update("rows/a", { text: "a".repeat(65_536) }))
      .toThrow(expect.objectContaining({ code: "quota_exceeded" }));
    engine.delete("rows/a");
    expect(engine.get("rows/a")).toBeNull();
    engine.delete("rows/b");
    expect(engine.get("rows/c")?.data).toEqual({ text: "c" });
  });

  it("enforces the final document count and rolls back an over-quota batch", () => {
    const capped = new DocumentEngine(file, { maxDocuments: 1 });
    try {
      capped.set("rows/one", { original: true });
      expect(() => capped.batch([
        { action: "update", path: "rows/one", data: { original: false } },
        { action: "set", path: "rows/two", data: {} },
      ])).toThrow(expect.objectContaining({ code: "quota_exceeded" }));
      expect(capped.get("rows/one")).toMatchObject({ data: { original: true }, version: 1 });
      expect(capped.get("rows/two")).toBeNull();
      capped.batch([{ action: "set", path: "rows/two", data: {} }, { action: "delete", path: "rows/one" }]);
      expect(capped.get("rows/one")).toBeNull();
      expect(capped.get("rows/two")?.version).toBe(2);
    } finally {
      capped.close();
    }
  });

  it("rolls back a batch that would grow the SQLite file beyond the byte cap", () => {
    engine.set("rows/one", { original: true });
    const original = readFileSync(file);
    const capped = new DocumentEngine(file, { maxBytes: statSync(file).size });
    try {
      expect(readFileSync(file)).toEqual(original);
      expect(() => capped.batch([
        { action: "set", path: "rows/one", data: { original: false } },
        { action: "set", path: "rows/huge", data: { text: "x".repeat(32 * 1024) } },
      ])).toThrow(expect.objectContaining({ code: "quota_exceeded" }));
      expect(capped.get("rows/one")).toMatchObject({ data: { original: true }, version: 1 });
      expect(capped.get("rows/huge")).toBeNull();
      expect(readFileSync(file)).toEqual(original);
      expect(capped.set("rows/small", {}).version).toBe(2);
      expect(statSync(file).size).toBe(original.byteLength);
    } finally {
      capped.close();
    }
  });

  it("does not commit schema pages when the byte cap is smaller than an empty database", () => {
    const newFile = join(directory, "small.sqlite");
    expect(() => new DocumentEngine(newFile, { maxBytes: 1 })).toThrow(expect.objectContaining({
      code: "quota_exceeded",
    }));
    const reopened = new DocumentEngine(newFile);
    try {
      expect(reopened.get("rows/one")).toBeNull();
      expect(reopened.set("rows/one", {}).version).toBe(1);
    } finally {
      reopened.close();
    }
  });
});
