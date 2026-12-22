import { describe, expect, it } from "vitest";
import {
  parseCollectionPath,
  parseDocumentPath,
  validateDocumentBody,
} from "@reslope/contracts/artifact-data";

describe("artifact data paths", () => {
  it("parses root and nested collections and splits a document for storage", () => {
    expect(parseCollectionPath("days")).toEqual({ path: "days", segments: ["days"] });
    const path = "days/2026-12-06/Items";
    expect(parseCollectionPath(path)).toEqual({
      path,
      segments: ["days", "2026-12-06", "Items"],
    });
    expect(parseDocumentPath(`${path}/Item_1`)).toEqual({
      path: `${path}/Item_1`,
      segments: ["days", "2026-12-06", "Items", "Item_1"],
      collection: path,
      id: "Item_1",
    });
  });

  it("preserves case and all punctuation supported by the reference", () => {
    const path = ".Cache_1/User.name~a:b@example+v-2";
    expect(parseDocumentPath(path).path).toBe(path);
    expect(parseDocumentPath("node_modules/.git").path).toBe("node_modules/.git");
  });

  it.each([
    null, undefined, 12, {}, ["a", "b"], "", "/a/b", "a/b/", "a//b",
    "../a", "./b", "a/.", "a/..", "a/../b/c", "a/./b/c", "a\\b/c",
    "a/%2E%2E", "a/%2Fb", "a,b/c", "a/b{c}", "a/b c", "a/b\n", "a/b\0",
    "a/café", "a/😀",
  ].map((path) => [path]))("rejects malformed path %j", (path) => {
    expect(() => parseDocumentPath(path)).toThrow(TypeError);
    expect(() => parseCollectionPath(path)).toThrow(TypeError);
  });

  it("requires even segment counts for documents and odd counts for collections", () => {
    expect(() => parseDocumentPath("a")).toThrow(TypeError);
    expect(() => parseCollectionPath("a/b")).toThrow(TypeError);
  });

  it("allows at most 200 bytes in a segment", () => {
    expect(parseCollectionPath("x".repeat(200)).path).toHaveLength(200);
    expect(() => parseCollectionPath("x".repeat(201))).toThrow(TypeError);
    expect(() => parseDocumentPath(`items/${"x".repeat(201)}`)).toThrow(TypeError);
  });

  it("counts separators in the 1,000-byte path limit", () => {
    const segment = "x".repeat(200);
    const collection = [segment, segment, segment, segment, "x".repeat(196)].join("/");
    const document = [segment, segment, segment, segment, "x".repeat(194), "x"].join("/");
    expect(parseCollectionPath(collection).path).toHaveLength(1000);
    expect(parseDocumentPath(document).path).toHaveLength(1000);
    expect(() => parseCollectionPath(`${collection}x`)).toThrow(TypeError);
    expect(() => parseDocumentPath(`${document}x`)).toThrow(TypeError);
  });

  it("allows up to 16 document segments and 15 collection segments", () => {
    const collection = Array(15).fill("x").join("/");
    const document = `${collection}/x`;
    expect(parseCollectionPath(collection).segments).toHaveLength(15);
    expect(parseDocumentPath(document).segments).toHaveLength(16);
    expect(() => parseCollectionPath(`${document}/x`)).toThrow(TypeError);
    expect(() => parseDocumentPath(`${document}/x/x`)).toThrow(TypeError);
  });
});

describe("artifact data bodies", () => {
  it("serializes plain JSON without changing fields or mutating the input", () => {
    const nested = Object.freeze({ labels: ["café", null], active: true, score: 42 });
    const body = Object.freeze(Object.assign(Object.create(null), {
      ["__proto__"]: { ordinary: true },
      constructor: "also a field",
      toJSON: "a field, too",
      first: nested,
      second: nested,
    }));
    const json = JSON.stringify(body);
    expect(validateDocumentBody(body)).toEqual({
      json,
      byteLength: new TextEncoder().encode(json).byteLength,
    });
    expect(validateDocumentBody({})).toEqual({ json: "{}", byteLength: 2 });
  });

  it.each([null, undefined, [], 42, false, "{}", new Date(0), new Map(), new (class {})()].map((body) => [body]))(
    "requires a plain object root (%j)",
    (body) => expect(() => validateDocumentBody(body)).toThrow(TypeError),
  );

  it.each([
    undefined, NaN, Infinity, -Infinity, 1n, Symbol("value"), () => null,
    new Number(1), new Map(), new Date(0), new (class {})(), Array(1),
    [undefined], Object.assign([1], { extra: true }), { [Symbol("key")]: true },
    Object.defineProperty({}, "hidden", { value: true }),
  ].map((value) => [value]))("rejects non-JSON values and shapes at any depth (%s)", (value) => {
    expect(() => validateDocumentBody({ outer: [value] })).toThrow(TypeError);
  });

  it("rejects cycles", () => {
    const body = { array: [] as unknown[] };
    body.array.push(body);
    expect(() => validateDocumentBody(body)).toThrow(TypeError);
  });

  it("rejects accessors and serialization hooks without invoking them", () => {
    let calls = 0;
    const getter = { get value() { calls++; return "value"; } };
    const hook = { toJSON() { calls++; return {}; } };
    expect(() => validateDocumentBody({ getter })).toThrow(TypeError);
    expect(() => validateDocumentBody({ hook })).toThrow(TypeError);
    expect(calls).toBe(0);
  });

  it("counts the root and nested arrays and objects as levels, even when empty", () => {
    function nestedBody(depth: number, leaf: unknown = {}): unknown {
      let value = leaf;
      for (let level = depth - 1; level > 0; level--) {
        value = level % 2 === 0 ? [value] : { child: value };
      }
      return value;
    }
    expect(() => validateDocumentBody(nestedBody(32))).not.toThrow();
    expect(() => validateDocumentBody(nestedBody(33))).toThrow(TypeError);
    expect(() => validateDocumentBody(nestedBody(33, true))).not.toThrow();
  });

  it("enforces the inclusive 256 KiB limit on compact UTF-8 JSON", () => {
    const limit = 256 * 1024;
    const ascii = "x".repeat(limit - 8);
    expect(validateDocumentBody({ x: ascii }).byteLength).toBe(limit);
    expect(() => validateDocumentBody({ x: `${ascii}x` })).toThrow(RangeError);

    const multibyte = "é".repeat((limit - 10) / 2);
    const boundary = { x: multibyte + "\n" };
    expect(validateDocumentBody(boundary).byteLength).toBe(limit);
    expect(() => validateDocumentBody({ x: boundary.x + "x" })).toThrow(RangeError);
  });

  it("rejects an oversized body made of repeated references", () => {
    let value: unknown = "x";
    for (let level = 0; level < 30; level++) value = [value, value];
    expect(() => validateDocumentBody({ value })).toThrow(RangeError);
  });
});
