import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DocumentEngine, type DocumentPage, type DocumentPredicate, type DocumentQuery } from "@/lib/data/engine";

let directory: string;
let file: string;
let engine: DocumentEngine;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "artifact-queries-"));
  file = join(directory, "data.sqlite");
  engine = new DocumentEngine(file);
});

afterEach(() => {
  engine.close();
  rmSync(directory, { recursive: true, force: true });
});

const paths = (page: DocumentPage) => page.documents.map(({ path }) => path);

describe("artifact document reads", () => {
  it("lists just the immediate documents of the exact collection, in ID order", () => {
    for (const path of ["rows/c", "rows/a/children/one", "rows/-", "rows/A", "rows-other/a", "Rows/b", "rows/b"]) {
      engine.set(path, { path });
    }
    const first = engine.list("rows", { limit: 2 });
    expect(paths(first)).toEqual(["rows/-", "rows/A"]);
    expect(first.documents[0]).toEqual(engine.get("rows/-"));
    const second = engine.list("rows", { limit: 2, cursor: first.cursor! });
    expect(paths(second)).toEqual(["rows/b", "rows/c"]);
    expect(second.cursor).toBeNull();
    expect(paths(engine.list("rows/a/children"))).toEqual(["rows/a/children/one"]);
    expect(engine.list("empty")).toEqual({ documents: [], cursor: null });
    expect(() => engine.list("rows/b")).toThrow(expect.objectContaining({ code: "invalid_argument" }));
  });

  it("applies typed AND filters, including structural equality and missing fields", () => {
    const values = {
      a: { value: 1, active: true, tags: [1] },
      b: { value: "1", active: true, tags: ["1"] },
      c: { value: true, active: true, tags: true },
      d: { value: 2, active: false, tags: [true, 1] },
      e: { value: null, active: true, tags: [null, { a: 1, b: 2 }] },
      f: { active: true },
      g: { value: { a: 1, b: [2, 3] } },
      h: { value: [2, 3] },
    };
    for (const [id, data] of Object.entries(values)) engine.set(`rows/${id}`, data);

    const match = (op: DocumentPredicate["op"], value: unknown, field = "value") =>
      paths(engine.query("rows", { where: [{ field, op, value }] }));
    expect(match("==", 1)).toEqual(["rows/a"]);
    expect(match("==", null)).toEqual(["rows/e"]);
    expect(match("!=", 1)).toEqual(["rows/b", "rows/c", "rows/d", "rows/e", "rows/g", "rows/h"]);
    expect(match("<", 2)).toEqual(["rows/a"]);
    expect(match("<=", 2)).toEqual(["rows/a", "rows/d"]);
    expect(match(">", 1)).toEqual(["rows/d"]);
    expect(match(">=", 1)).toEqual(["rows/a", "rows/d"]);
    expect(match("in", [true, "1", null])).toEqual(["rows/b", "rows/c", "rows/e"]);
    expect(match("not-in", [true, "1", null])).toEqual(["rows/a", "rows/d", "rows/g", "rows/h"]);
    expect(match("in", [])).toEqual([]);
    expect(match("not-in", [])).toEqual(["rows/a", "rows/b", "rows/c", "rows/d", "rows/e", "rows/g", "rows/h"]);
    expect(match("array-contains", 1, "tags")).toEqual(["rows/a", "rows/d"]);
    expect(match("array-contains", { b: 2, a: 1 }, "tags")).toEqual(["rows/e"]);
    expect(match("==", { b: [2, 3], a: 1 })).toEqual(["rows/g"]);
    expect(match("==", [3, 2])).toEqual([]);
    expect(paths(engine.query("rows", { where: [
      { field: "value", op: "in", value: [1, 2] },
      { field: "active", op: "==", value: true },
    ] }))).toEqual(["rows/a"]);
  });

  it("paginates mixed sort values, ties and missing fields in both directions", () => {
    const values = {
      b: { score: 2 }, a: { score: 2 }, c: { score: "1" }, d: { score: null },
      e: { score: false }, f: {}, g: {}, h: { score: 10 }, i: { score: [] }, j: { score: {} },
    };
    for (const [id, data] of Object.entries(values)) engine.set(`rows/${id}`, data);
    for (const [direction, expected] of [
      ["asc", ["d", "e", "a", "b", "h", "c", "i", "j", "f", "g"]],
      ["desc", ["j", "i", "c", "h", "a", "b", "e", "d", "f", "g"]],
    ] as const) {
      for (const limit of [1, 3]) {
        let cursor: string | null = null;
        for (let index = 0; index < expected.length; index += limit) {
          const page: DocumentPage = engine.query("rows", {
            order_by: { field: "score", direction }, limit, cursor: cursor ?? undefined,
          });
          expect(paths(page)).toEqual(expected.slice(index, index + limit).map((id) => `rows/${id}`));
          cursor = page.cursor;
        }
        expect(cursor).toBeNull();
      }
    }
  });

  it("filters visibility before finding another page, and before collection counts", () => {
    for (const path of ["rows/a", "rows/b", "rows/c", "rows/d", "rows/d/child/a", "private/a"]) {
      engine.set(path, { score: 1 });
    }
    const filter = { cursorScope: "viewer:A", canRead: (path: string) => ["rows/b", "rows/d"].includes(path) };
    const before = readFileSync(file);
    const first = engine.list("rows", { limit: 1 }, filter);
    expect(paths(first)).toEqual(["rows/b"]);
    const second = engine.list("rows", { limit: 1, cursor: first.cursor! }, filter);
    expect(second.cursor).toBeNull();
    expect(paths(second)).toEqual(["rows/d"]);
    expect(paths(engine.query("rows", { order_by: { field: "score" } }, filter))).toEqual(["rows/b", "rows/d"]);
    expect(engine.describe(filter)).toMatchObject({ collections: [{ path: "rows", count: 2 }] });
    expect(engine.describe(filter).total_bytes).toBeUndefined();
    expect(engine.describe({ ...filter, includeTotalBytes: true }).total_bytes).toBe(before.length);
    expect(engine.describe()).toMatchObject({
      collections: [
        { path: "private", count: 1 },
        { path: "rows", count: 4 },
        { path: "rows/d/child", count: 1 },
      ],
      total_bytes: before.length,
      limits: { max_bytes: 25 * 1024 * 1024, max_documents: 25_000 },
    });
    expect(readFileSync(file)).toEqual(before);
  });

  it("binds bounded opaque cursors to the query, context, store and unchanged anchor", () => {
    const key = Buffer.alloc(32, 1);
    const other = new DocumentEngine(join(directory, "other.sqlite"), { cursor: { key, scope: "other site" } });
    const issuer = new DocumentEngine(file, { cursor: { key, scope: "this site" } });
    const replica = new DocumentEngine(file, { cursor: { key, scope: "this site" } });
    try {
      for (const db of [issuer, other]) {
        db.set("rows/private-anchor", { rank: 1, value: { a: 1, b: 2 } });
        db.set("rows/second", { rank: 2, value: { a: 1, b: 2 } });
      }
      const input = { where: [{ field: "value", op: "==" as const, value: { a: 1, b: 2 } }],
        order_by: { field: "rank" }, limit: 1 };
      const context = { cursorScope: "viewer:A/current/policy:1", canRead: () => true };
      const cursor = issuer.query("rows", input, context).cursor!;
      const invalid = expect.objectContaining({ code: "invalid_argument" });
      expect(cursor.length).toBeLessThan(400);
      expect(Buffer.from(cursor, "base64url").includes("private-anchor")).toBe(false);
      expect(paths(replica.query("rows", { ...input, cursor }, context))).toEqual(["rows/second"]);
      for (const options of [
        { ...input, cursor: (cursor[0] === "A" ? "B" : "A") + cursor.slice(1) },
        { ...input, cursor: cursor + "=" },
        { ...input, cursor, limit: 2 },
        { ...input, cursor, where: [{ field: "rank", op: "==" as const, value: 1 }] },
        { ...input, cursor, order_by: { field: "rank", direction: "desc" as const } },
      ]) expect(() => issuer.query("rows", options, context)).toThrow(invalid);
      expect(() => issuer.query("other", { ...input, cursor }, context)).toThrow(invalid);
      expect(() => issuer.list("rows", { limit: 1, cursor }, context)).toThrow(invalid);
      expect(() => other.query("rows", { ...input, cursor }, context)).toThrow(invalid);
      expect(() => issuer.query("rows", { ...input, cursor }, { ...context, cursorScope: "viewer:B" })).toThrow(invalid);
      expect(() => issuer.query("rows", { ...input, cursor }, { ...context, canRead: () => false })).toThrow(invalid);
      issuer.delete("rows/private-anchor");
      issuer.set("rows/private-anchor", { rank: 1, value: { a: 1, b: 2 } });
      expect(() => replica.query("rows", { ...input, cursor }, context)).toThrow(invalid);
    } finally {
      replica.close();
      issuer.close();
      other.close();
    }
  });

  it("validates query shape, field types and limits while treating property names as literal keys", () => {
    engine.set("rows/text", JSON.parse('{"a.b":1,"nested":{"a":1},"x\' OR 1=1 --":2,"":3,"__proto__":4}'));
    for (const [field, value] of [["a.b", 1], ["x' OR 1=1 --", 2], ["", 3], ["__proto__", 4]] as const) {
      expect(paths(engine.query("rows", { where: [{ field, op: "==", value }] }))).toEqual(["rows/text"]);
    }
    for (const field of ["nested.a", "constructor"]) {
      expect(paths(engine.query("rows", { where: [{ field, op: "!=", value: 0 }] }))).toEqual([]);
    }
    const predicate = { field: "a.b", op: "==", value: 1 } as const;
    expect(paths(engine.query("rows", { where: Array(10).fill(predicate), limit: 1000 }))).toEqual(["rows/text"]);
    expect(paths(engine.query("rows", { where: [{ ...predicate, op: "in", value: Array(30).fill(1) }] }))).toEqual(["rows/text"]);
    for (const options of [
      { limit: 0 }, { limit: -1 }, { limit: 1001 }, { limit: 1.5 }, { limit: "1" },
      { order_by: [{ field: "a.b" }, { field: "nested" }] }, { order_by: { field: 1 } },
      { order_by: { field: "a.b", direction: "up" } },
      { where: Array(11).fill(predicate) }, { where: [undefined] },
      { where: [{ ...predicate, field: 1 }] }, { where: [{ ...predicate, op: "matches" }] },
      { where: [{ ...predicate, value: undefined }] }, { where: [{ ...predicate, value: Infinity }] },
      { where: [{ ...predicate, op: "in", value: Array(31).fill(1) }] },
      { where: [{ ...predicate, op: "in", value: "1" }] },
    ]) expect(() => engine.query("rows", options as DocumentQuery)).toThrow(expect.objectContaining({ code: "invalid_argument" }));
  });
});
