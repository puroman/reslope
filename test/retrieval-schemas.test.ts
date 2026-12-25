import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { expect, it } from "vitest";
import {
  findAnswerSchema, findRequestSchema, grepAnswerSchema, grepRequestSchema, patchAnswerSchema, patchRequestSchema,
  readAnswerSchema, readRequestSchema, renderRetrievalCliCall, renderRetrievalHttpCall, renderRetrievalMcpCall,
  retrievalErrorSchema, RETRIEVAL_ERROR_HINTS, RETRIEVAL_LIMITS, RETRIEVAL_NOTICE,
  type FindAnswer, type FindRequest, type GrepAnswer, type GrepRequest, type PatchAnswer, type PatchRequest,
  type ReadAnswer, type ReadRequest, type RetrievalCall, type RetrievalError,
} from "@reslope/contracts/retrieval";

const validator = new AjvJsonSchemaValidator();
const citation = { slug: "sample", url: "https://example.test/s/sample", versionId: "ver_example" };
const at = "text:file/资料/示例 @123#abc123.md@42#0abc12";
const sourceAt = "source:example.txt@0";
const notice = RETRIEVAL_NOTICE;
const patch = {
  slug: citation.slug, path: "example.txt", expected_version: citation.versionId, edits: [{ old_str: "first", new_str: "" }],
} satisfies PatchRequest;
const recovery = { op: "read", args: { slug: citation.slug, at } } satisfies RetrievalCall;
const error = {
  code: "offset_out_of_range", total: 99, message: "Offset exceeds the text size.",
  hint: RETRIEVAL_ERROR_HINTS.offset_out_of_range, next: { op: "read", args: { slug: citation.slug } },
} satisfies RetrievalError;

it.each([
  {
    name: "find request", schema: findRequestSchema,
    valid: { queries: ["one", "two"], slug: citation.slug, max_chars: RETRIEVAL_LIMITS.minFindChars } satisfies FindRequest,
    invalid: { queries: ["one", "two", "three", "four", "five"] },
  },
  {
    name: "find answer", schema: findAnswerSchema,
    valid: {
      notice, next: "cursor", omitted: 2, results: [{
        ...citation, title: "Sample", access: "public", relationship: "public", matched: "partial", missing: ["two"],
        matches: [{ at, file: "example.txt", source: "file", snippet: "one" }], stale: true,
      }],
    } satisfies FindAnswer,
    invalid: { notice, results: [{ ...citation, url: "/s/sample" }] },
  },
  {
    name: "grep request", schema: grepRequestSchema,
    valid: { q: "sample", in: "text", case: false, context: 0 } satisfies GrepRequest,
    invalid: { slug: citation.slug },
  },
  {
    name: "grep answer", schema: grepAnswerSchema,
    valid: {
      notice, matches: [{ ...citation, at, file: "example.txt", line: 1, before: "", match: "one", after: "" }],
      count: 1, scanned: 1, skipped: [],
    } satisfies GrepAnswer,
    invalid: { notice, matches: [], count: -1, scanned: 1, skipped: [] },
  },
  {
    name: "read request", schema: readRequestSchema,
    valid: { slug: citation.slug, at, max_chars: 200 } satisfies ReadRequest,
    invalid: { slug: citation.slug, offset: -1 },
  },
  {
    name: "read answer", schema: readAnswerSchema,
    valid: {
      notice, url: citation.url, versionId: citation.versionId, at, text: "one", total: 99,
      outline: [{ file: "example.txt", source: "file", chars: 99 }], changed: true,
    } satisfies ReadAnswer,
    invalid: { notice, url: "", versionId: citation.versionId, at, text: "one", total: 99 },
  },
  {
    name: "patch request", schema: patchRequestSchema,
    valid: patch, invalid: { ...patch, edits: [] },
  },
  {
    name: "patch answer", schema: patchAnswerSchema,
    valid: { versionId: citation.versionId, edits: [{ at: sourceAt }] } satisfies PatchAnswer,
    invalid: { versionId: citation.versionId, edits: [{}] },
  },
  {
    name: "structured error", schema: retrievalErrorSchema,
    valid: error, invalid: { ...error, next: { op: "read", args: {} } },
  },
])("validates the $name schema", ({ schema, valid, invalid }) => {
  const validate = validator.getValidator(schema);
  expect(validate(valid)).toMatchObject({ valid: true });
  expect(validate(invalid)).toMatchObject({ valid: false });
});

it("renders the same locator continuation for MCP, CLI, and HTTP", () => {
  expect(renderRetrievalMcpCall(recovery)).toEqual({
    name: "reslope_read", arguments: recovery.args,
  });
  expect(renderRetrievalCliCall(recovery)).toBe(`reslope read sample --at='${at}'`);
  expect(renderRetrievalHttpCall(recovery)).toEqual({
    method: "GET", path: "/api/v1/artifacts/sample/text?" + new URLSearchParams({ at }),
  });
});

it("preserves connection settings in read continuations, but never prints a share token", () => {
  const settings = { base: "https://other.example", tenant: "team", shareToken: "share-example", json: true };
  expect(renderRetrievalCliCall(recovery, settings)).toBe(`reslope --base='https://other.example' --tenant=team --json read sample --at='${at}'`);
});

it("renders library and artifact grep with the requested case and scope", () => {
  const library = { op: "grep", args: { q: "-a'b", case: false } } satisfies RetrievalCall;
  expect(renderRetrievalCliCall(library)).toBe("reslope grep -i -- '-a'\\''b'");
  expect(renderRetrievalHttpCall(library)).toEqual({ method: "GET", path: "/api/v1/grep?q=-a%27b&case=0" });
  expect(renderRetrievalHttpCall({ op: "grep", args: { slug: "a/b", q: "one", in: "source" } })).toEqual({
    method: "GET", path: "/api/v1/artifacts/a%2Fb/grep?q=one&in=source",
  });
});

it("renders patch edits and their version guard", () => {
  const call = { op: "edit", args: patch } satisfies RetrievalCall;
  expect(renderRetrievalMcpCall(call)).toEqual({ name: "reslope_edit", arguments: patch });
  expect(renderRetrievalCliCall(call)).toBe("reslope edit sample example.txt --expected-version=ver_example --old=first --new=''");
  expect(renderRetrievalHttpCall(call)).toEqual({
    method: "POST", path: "/api/v1/artifacts/sample/edit?expected_version=ver_example",
    body: { path: patch.path, edits: patch.edits },
  });
});

it("renders find with repeated tag filters", () => {
  const call = { op: "find", args: { query: "one two", tags: ["a", "b"], include_drafts: true } } satisfies RetrievalCall;
  expect(renderRetrievalCliCall(call)).toBe("reslope find 'one two' --tag=a --tag=b --include-drafts");
  expect(renderRetrievalHttpCall(call)).toEqual({ method: "GET", path: "/api/v1/search?q=one+two&tag=a&tag=b&include_drafts=1" });
});

it("renders a listing through its HTTP collection", () => {
  expect(renderRetrievalHttpCall({ op: "find", args: { cursor: "a+b" } })).toEqual({
    method: "GET", path: "/api/v1/me/artifacts?cursor=a%2Bb",
  });
  expect(renderRetrievalHttpCall({ op: "find", args: { scope: "public" } })).toEqual({
    method: "GET", path: "/api/v1/artifacts",
  });
});

it("rejects dot-segment artifact slugs when building an HTTP path", () => {
  expect(() => renderRetrievalHttpCall({ op: "read", args: { slug: ".." } })).toThrow(RangeError);
});
