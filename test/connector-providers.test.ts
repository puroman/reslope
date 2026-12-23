import { expect, it } from "vitest";
import { connectorsSchema } from "@reslope/contracts/capabilities";
import { connectorHeaders, connectorOutputGuard, connectorReads } from "@/lib/connector-providers";
import { connectorHost } from "@/lib/site-connectors";

it("reads only the declared Google document and projects the body text from every tab", () => {
  const documentId = "1docs_ab-c";
  const { test } = connectorsSchema.parse({ test: { type: "google_docs", every: "1h", requests: {
    read: { documentId, into: "live/notes" },
  } } });
  const host = connectorHost(test);
  expect(host).toBe("docs.googleapis.com");
  const [request] = connectorReads(test, host, new Map());
  expect(request).toMatchObject({
    method: "GET",
    url: "https://docs.googleapis.com/v1/documents/1docs_ab-c?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS",
  });
  const paragraph = (content: string) => ({ paragraph: { elements: [{ textRun: { content } }] } });
  const tab = (content: unknown[], childTabs = []) => ({ documentTab: { body: { content } }, childTabs });
  const child = tab([{ table: { tableRows: [{ tableCells: [{ content: [paragraph("Child\n")] }] }] } }]);
  expect(request.documents({ documentId, title: "Notes", ignored: "secret",
    tabs: [{ ...tab([paragraph("Parent\n")]), childTabs: [child] }],
  }, "now")).toEqual([{ path: "live/notes", data: { documentId, title: "Notes", text: "Parent\nChild\n", fetchedAt: "now" } }]);
  expect(() => request.documents({ documentId: "different", title: "Notes", tabs: [] }, "now")).toThrow();
  for (const id of ["../private", "id%2Fescape", "https://docs.google.com/document/d/id", "id?x=1", "id\n"]) {
    expect(connectorsSchema.safeParse({ test: { ...test, requests: { read: { documentId: id, into: "live/notes" } } } }).success).toBe(false);
  }
});

const key = "test-connector-credential+/";
const fetchedAt = "2026-12-07T14:00:00.000Z";
const target = { collection: "live", key: "id" };
const row = { id: "one", title: "Synthetic record" };
const sample = { into: target };
const inputs = new Map([["raw/metrics", { count: 42 }]]);

it.each([
  { type: "revenuecat", host: "api.revenuecat.com", path: "/v2/projects", body: { items: [row] } },
  { type: "stripe", host: "api.stripe.com", path: "/v1/products", body: { data: [row] } },
  { type: "github", host: "api.github.com", path: "/repos/example/repo/issues", body: [row] },
  { type: "sentry", host: "sentry.io", path: "/api/0/organizations/example/issues/", body: [row] },
  { type: "notion", host: "api.notion.com", path: "/v1/blocks/example/children", body: { results: [row] } },
  { type: "slack", host: "slack.com", path: "/api/conversations.list", body: { ok: true, channels: [row] } },
])("reads and maps synthetic $type provider data", ({ type, host, path, body }) => {
  const { test } = connectorsSchema.parse({ test: { type, every: "1h", requests: { list: { ...sample, get: path, query: { limit: 1 } } } } });
  expect(connectorHost(test)).toBe(host);
  const headers = new Headers(connectorHeaders(test, key));
  expect(headers.get("authorization")).toBe("Bearer " + key);
  if (type === "github") expect(headers.get("user-agent")).toBe("reslope-live");
  if (type === "notion") expect(headers.get("notion-version")).toBe("2025-09-03");
  const [request] = connectorReads(test, host, inputs);
  expect(request).toMatchObject({ url: "https://" + host + path + "?limit=1", method: "GET" });
  expect(request.documents(body, fetchedAt)).toEqual([{ path: "live/one", data: { ...row, fetchedAt } }]);
});

it("accepts a single Linear query and maps a nested provider envelope", () => {
  const { test } = connectorsSchema.parse({ test: { type: "linear", every: "1h", requests: {
    list: { ...sample, post: "/graphql", body: { query: "query List { issues { nodes { id title } } }" } },
  } } });
  const [request] = connectorReads(test, connectorHost(test), inputs);
  expect(request).toMatchObject({ url: "https://api.linear.app/graphql", method: "POST" });
  expect(new Headers(connectorHeaders(test, key)).get("authorization")).toBe(key);
  expect(request.documents({ data: { issues: { nodes: [row] } } }, fetchedAt)[0].path).toBe("live/one");
  expect(() => request.documents({ errors: [{ message: "Synthetic failure" }] }, fetchedAt)).toThrow();
});

it.each([
  { type: "linear", request: { post: "/graphql", body: { query: "mutation { example }" } } },
  { type: "stripe", request: { post: "/v1/products", body: {} } },
  { type: "slack", request: { get: "/api/chat.postMessage" } },
  { type: "notion", request: { post: "/v1/pages", body: {} } },
])("refuses operations outside the $type read API", ({ type, request }) => {
  const { test } = connectorsSchema.parse({ test: { type, every: "1h", requests: { write: { ...sample, ...request } } } });
  expect(() => connectorReads(test, connectorHost(test), inputs)).toThrow("supported read operations");
});

it.each(["anthropic", "openai"] as const)("constructs a fixed %s request and stores its text", type => {
  const { test } = connectorsSchema.parse({ test: { type, every: "1h", requests: {
    summary: { model: "test-model", prompt: "Summarize the count.", inputs: ["raw/metrics"], max_tokens: 100, into: "live/summary" },
  } } });
  const [request] = connectorReads(test, connectorHost(test), inputs);
  const headers = new Headers(connectorHeaders(test, key));
  const body = JSON.parse(request.body!);
  expect(body.messages[0].content).toContain('{"raw/metrics":{"count":42}}');
  expect(request.reservedTokens).toBeGreaterThan(100);
  if (type === "anthropic") {
    expect(request.url).toBe("https://api.anthropic.com/v1/messages");
    expect(headers.get("x-api-key")).toBe(key);
    expect(body.max_tokens).toBe(100);
  } else {
    expect(request.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(headers.get("authorization")).toBe("Bearer " + key);
    expect(body).toMatchObject({ max_completion_tokens: 100, store: false });
  }
  const reply = type === "anthropic" ? { content: [{ type: "text", text: "42" }] } : { choices: [{ message: { content: "42" } }] };
  expect(request.documents(reply, fetchedAt)).toEqual([{ path: "live/summary", data: { text: "42", fetchedAt } }]);
});

it("projects approved HTTPS fields and rejects common credential echoes in retained data", () => {
  const { test } = connectorsSchema.parse({ test: { type: "http", host: "status.example.test", every: "1h", requests: {
    status: { get: "/metrics", into: "live/status", keep: ["count"] },
  } } });
  const [request] = connectorReads(test, connectorHost(test), inputs);
  const check = connectorOutputGuard(key, connectorHeaders(test, key));
  const [safe] = request.documents({ count: 42, discarded: key }, fetchedAt);
  expect(safe.data).toEqual({ count: 42, fetchedAt });
  expect(() => check(safe)).not.toThrow();
  for (const echo of [
    key, encodeURIComponent(key), Buffer.from(key).toString("base64"), Buffer.from(key).toString("hex"),
    Buffer.from("Bearer " + key).toString("base64"),
  ]) {
    const [leak] = request.documents({ count: { echo } }, fetchedAt);
    expect(() => check(leak)).toThrow("contains its credential");
  }
});
