import { connectorIntervalMs } from "@reslope/contracts/capabilities";
import { describe, expect, it } from "vitest";
import { capabilityDeclarationSchema, connectorsSchema, usedCapabilities, validateCapabilityDeclaration } from "@reslope/contracts/capabilities";
import { ALERT_KINDS, dataRuntimeProtocol } from "@reslope/contracts/artifact-data-runtime";

describe("database rule declarations", () => {
  const valid = [
    { name: "default rules", rules: [] },
    { name: "admin writes", rules: [{ path: "results", write: "admin" }] },
    { name: "a deeper read minimum", rules: [
      { path: "results", read: "admin", write: "admin" },
      { path: "results/today/notes", read: "view" },
    ] },
    { name: "self writes with inherited reads", rules: [{ path: "votes/{self}", write: "interact" }] },
    { name: "self minimums", rules: [{ path: "drafts/{self}", read: "self", write: "self" }] },
    { name: "private subtree prefix", rules: [{ path: "data/users", read: "view", write: "interact" }] },
    { name: "a complete parent after its self rule", rules: [
      { path: "days/current/votes/{self}", write: "self" },
      { path: "days/current/votes", read: "view", write: "owner" },
    ] },
    { name: "a deeper rule with an unrelated ancestor", rules: [
      { path: "days", read: "admin" },
      { path: "days/current/votes/{self}", write: "interact" },
    ] },
    { name: "an explicit root rule", rules: [{ path: "", read: "owner" }] },
    { name: "a self selector directly under the root", rules: [{ path: "{self}", read: "self" }] },
    { name: "case-sensitive logical keys", rules: [
      { path: "Polls/spring~v2:@+1", write: "admin" },
      { path: "polls/spring~v2:@+1", write: "owner" },
    ] },
    { name: "64 rules", rules: Array.from({ length: 64 }, (_, i) => ({ path: `polls-${i}`, write: "admin" })) },
  ];

  it.each(valid)("accepts $name", ({ rules }) => {
    const declaration = { db: { rules } };
    expect(capabilityDeclarationSchema.parse(declaration)).toEqual(declaration);
  });

  const invalid = [
    { name: "a parent with just read", rules: [{ path: "votes", read: "view" }, { path: "votes/{self}", write: "interact" }], issue: [0, "write"] },
    { name: "a parent with just write", rules: [{ path: "votes/{self}", write: "self" }, { path: "votes", write: "admin" }], issue: [1, "read"] },
    { name: "an incomplete explicit root beside a root self selector", rules: [{ path: "", read: "view" }, { path: "{self}", write: "self" }], issue: [0, "write"] },
    { name: "a nonterminal self selector", rules: [{ path: "votes/{self}/notes", write: "interact" }], issue: [0, "path"] },
    { name: "two self selectors", rules: [{ path: "votes/{self}/{self}", read: "self" }], issue: [0, "path"] },
    { name: "self read on a literal selector", rules: [{ path: "votes", read: "self" }], issue: [0, "read"] },
    { name: "self write on a literal selector", rules: [{ path: "votes", write: "self" }], issue: [0, "write"] },
    { name: "duplicate selectors", rules: [{ path: "votes", read: "view" }, { path: "votes", write: "interact" }], issue: [1, "path"] },
    { name: "duplicate root selectors", rules: [{ path: "", read: "view" }, { path: "", write: "interact" }], issue: [1, "path"] },
    { name: "an unknown minimum", rules: [{ path: "votes", read: "none" }], issue: [0, "read"] },
    { name: "rule 65", rules: Array.from({ length: 65 }, (_, i) => ({ path: `polls-${i}`, write: "admin" })), issue: [] },
  ];

  it.each(invalid)("rejects $name", ({ rules, issue }) => {
    const result = capabilityDeclarationSchema.safeParse({ db: { rules } });
    expect(result.error?.issues.map(issue => issue.path)).toContainEqual(["db", "rules", ...issue]);
  });

  it.each([
    "/votes", "votes/", "votes//id", "./votes", "votes/..", "votes\\id", "votes%2fid", "votes%5cid",
    "votes/{anyone}", "votes/id-{self}", "votes/*", "votes/♥", "votes/id\n", " votes", "votes ",
    "a".repeat(201), Array(17).fill("a").join("/"),
    [...Array(4).fill("a".repeat(200)), "b".repeat(197)].join("/"),
  ])("rejects invalid logical selector %j", (path) => {
    expect(capabilityDeclarationSchema.safeParse({ db: { rules: [{ path, read: "view" }] } }).success).toBe(false);
  });

  it.each([
    "a".repeat(200), Array(16).fill("a").join("/"),
    [...Array(4).fill("a".repeat(200)), "b".repeat(196)].join("/"),
  ])("accepts a selector at the path limit", (path) => {
    expect(capabilityDeclarationSchema.safeParse({ db: { rules: [{ path, read: "view" }] } }).success).toBe(true);
  });
});

describe("capability declarations", () => {
  const valid = [
    { name: "identity without profile scopes", declaration: { user: {} } },
    { name: "empty identity scopes", declaration: { user: { scopes: [] } } },
    { name: "profile scope", declaration: { user: { scopes: ["profile"] } } },
    { name: "independent email scope", declaration: { user: { scopes: ["email"] } } },
    { name: "both identity scopes", declaration: { user: { scopes: ["profile", "email"] } } },
    { name: "default artifact configuration", declaration: { artifact: {} } },
    { name: "publishing requested", declaration: { artifact: { publish: true } } },
    { name: "publishing disabled", declaration: { artifact: { publish: false } } },
    { name: "publishing disabled via the legacy alias", declaration: { self: { publish: false } } },
    { name: "default asset configuration", declaration: { assets: {} } },
    { name: "editor uploads", declaration: { assets: { upload: "admin" } } },
    { name: "contributor uploads", declaration: { assets: { upload: "interact" } } },
    { name: "16 room topics", declaration: { room: { topics: Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`reaction-${i}`, "interact"]),
    ) } } },
    { name: "room topic punctuation, levels and length", declaration: { room: { topics: {
      "slide_1.next": "admin", "reset-all": "owner", [`a${"9".repeat(47)}`]: "view",
    } } } },
  ];

  it.each(valid)("accepts $name", ({ declaration }) => {
    expect(capabilityDeclarationSchema.parse(declaration)).toEqual(declaration);
  });

  const invalid = [
    { name: "scopes as a string", declaration: { user: { scopes: "profile" } }, path: ["user", "scopes"] },
    { name: "an unknown identity scope", declaration: { user: { scopes: ["contacts"] } }, path: ["user", "scopes", 0] },
    { name: "a null scope", declaration: { user: { scopes: [null] } }, path: ["user", "scopes", 0] },
    { name: "publish as a string", declaration: { artifact: { publish: "false" } }, path: ["artifact", "publish"] },
    { name: "a numeric publish flag on the legacy alias", declaration: { self: { publish: 0 } }, path: ["self", "publish"] },
    { name: "an upload level below interact", declaration: { assets: { upload: "view" } }, path: ["assets", "upload"] },
    { name: "an upload level above admin", declaration: { assets: { upload: "owner" } }, path: ["assets", "upload"] },
    { name: "upload as a boolean", declaration: { assets: { upload: true } }, path: ["assets", "upload"] },
    { name: "an array as a known config", declaration: { db: [] }, path: ["db"] },
    { name: "a null known config", declaration: { user: null }, path: ["user"] },
    { name: "a rule with an unknown policy field", declaration: { db: { rules: [{ path: "votes", wirte: "owner" }] } }, path: ["db", "rules", 0] },
  ];

  it.each(invalid)("rejects $name", ({ declaration, path }) => {
    const result = capabilityDeclarationSchema.safeParse(declaration);
    expect(result.error?.issues.map(issue => issue.path)).toContainEqual(path);
  });

  it.each([
    ["chat"], { chat: "self" }, { Chat: "member" },
    Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`reaction-${i}`, "interact"])),
  ])("preserves unrecognized room topics and warns", (topics) => {
    const declaration = { room: { topics } };
    const result = validateCapabilityDeclaration(declaration);
    expect(result.declaration).toEqual(declaration);
    expect(result.warnings).toContainEqual({ capability: "room", code: "inert_capability" });
    expect(result.warnings).toContainEqual({ capability: "room", option: "topics", code: "unrecognized_topics" });
  });

  it("keeps future fields and reports deferred and unknown capabilities as inert", () => {
    const declaration = {
      db: { rules: [], future: { enabled: true } },
      mcp: { servers: [{ name: "Example" }] },
      room: { topics: { chat: "interact" } },
      permissions: {},
      future: ["host", { enabled: true }],
      downloads: true,
    };
    const result = validateCapabilityDeclaration(declaration);
    expect(result.declaration).toEqual(declaration);
    expect(result.warnings).toHaveLength(5);
    expect(result.warnings).toContainEqual({ capability: "db", option: "future", code: "inert_option" });
    expect(result.warnings).toEqual(expect.arrayContaining(
      ["mcp", "room", "permissions", "future"].map(capability => ({ capability, code: "inert_capability" })),
    ));
  });

  it.each([null, true, [], "db", undefined])("rejects a declaration that is not an object (%j)", (input) => {
    expect(capabilityDeclarationSchema.safeParse(input).success).toBe(false);
  });

  it("preserves an explicit empty declaration", () => {
    expect(validateCapabilityDeclaration({})).toEqual({ declaration: {}, warnings: [] });
  });
});

describe("connector declarations", () => {
  const posthog = {
    type: "posthog", host: "us.posthog.com", project: "123456", every: "1h",
    requests: {
      paywall_by_day: { endpoint: "paywall_by_day", variables: { days: 30 }, into: { collection: "periods", key: "date" } },
      country_breakdown: { endpoint: "country_breakdown", into: "meta/current" },
    },
  };
  const httpRequest = { get: "/api/v1/summary", query: { limit: 10 }, keep: ["uptime", "incidents"], into: "live/status" };
  const http = {
    type: "http", host: "status.example.com", every: "1d",
    auth: { header: "Authorization", prefix: "Bearer " },
    requests: { summary: httpRequest },
  };
  const modelRequest = { model: "example-model", prompt: "Summarize the latest period.", inputs: ["periods/latest"], max_tokens: 600, into: "live/note" };
  const model = { type: "anthropic", every: "1d", requests: { note: modelRequest } };
  const catalogRequest = { get: "/read", into: "live/current" };
  const catalog = { type: "linear", every: "1h", requests: { read: catalogRequest } };
  const withRequests = (connector: object, request: object) => ({ ...connector, requests: { read: request } });

  it.each([
    posthog, { ...posthog, host: "eu.posthog.com" }, http, model, { ...model, type: "openai" },
    ...["revenuecat", "stripe", "linear", "github", "sentry", "notion", "slack"].map(type => ({ ...catalog, type })),
    withRequests(catalog, { post: "/graphql", body: { query: "{ issues { nodes { id } } }" }, into: "live/issues" }),
  ])("accepts a $type connector and preserves its declaration", connector => {
    const declaration = { connectors: { example: connector } };
    expect(validateCapabilityDeclaration(declaration)).toEqual({ declaration, warnings: [] });
  });

  it.each([
    { label: "an unknown type", connector: { ...http, type: "custom" } },
    { label: "a missing interval", connector: { ...http, every: undefined } },
    { label: "an unsupported interval", connector: { ...http, every: "30s" } },
    { label: "a missing HTTP host", connector: { ...http, host: undefined } },
    { label: "a URL in the host field", connector: { ...http, host: "https://status.example.com/api" } },
    { label: "a port in the host field", connector: { ...http, host: "status.example.com:8443" } },
    { label: "a custom PostHog host", connector: { ...posthog, host: "status.example.com" } },
    { label: "a missing PostHog project", connector: { ...posthog, project: undefined } },
    { label: "a catalog host override", connector: { ...catalog, host: "status.example.com" } },
    { label: "a model host override", connector: { ...model, host: "status.example.com" } },
    { label: "a secret field", connector: { ...http, secret: "key" } },
    { label: "a header value", connector: { ...http, auth: { ...http.auth, value: "key" } } },
    { label: "a header with a newline", connector: { ...http, auth: { header: "Authorization\n" } } },
    { label: "a header prefix with a newline", connector: { ...http, auth: { ...http.auth, prefix: "Bearer\r\n" } } },
    { label: "no requests", connector: { ...http, requests: {} } },
    { label: "a PostHog raw query", connector: withRequests(posthog, { endpoint: "daily", query: "SELECT 1", into: "live/current" }) },
    { label: "an HTTP POST", connector: withRequests(http, { post: "/read", body: {}, keep: ["uptime"], into: "live/current" }) },
    { label: "an HTTP request without fields to keep", connector: withRequests(http, { ...httpRequest, keep: undefined }) },
    { label: "an HTTP request with an empty field list", connector: withRequests(http, { ...httpRequest, keep: [] }) },
    { label: "an absolute request URL", connector: withRequests(http, { ...httpRequest, get: "https://elsewhere.example/read" }) },
    { label: "a scheme-relative request URL", connector: withRequests(http, { ...httpRequest, get: "//elsewhere.example/read" }) },
    { label: "a request URL containing a backslash", connector: withRequests(http, { ...httpRequest, get: "/\\elsewhere.example/read" }) },
    { label: "a request with both methods", connector: withRequests(catalog, { ...catalogRequest, post: "/read", body: {} }) },
    { label: "a POST without a fixed body", connector: withRequests(catalog, { post: "/read", into: "live/current" }) },
    { label: "a write method", connector: withRequests(catalog, { delete: "/read", into: "live/current" }) },
    { label: "a missing output", connector: withRequests(catalog, { ...catalogRequest, into: undefined }) },
    { label: "a collection in a document slot", connector: withRequests(catalog, { ...catalogRequest, into: "live" }) },
    { label: "a traversal in the output", connector: withRequests(catalog, { ...catalogRequest, into: "../current" }) },
    { label: "a document in a collection slot", connector: withRequests(catalog, { ...catalogRequest, into: { collection: "live/current", key: "date" } }) },
    { label: "an empty output key", connector: withRequests(catalog, { ...catalogRequest, into: { collection: "live", key: "" } }) },
    { label: "a collection in model inputs", connector: withRequests(model, { ...modelRequest, inputs: ["periods"] }) },
    { label: "a collection as model output", connector: withRequests(model, { ...modelRequest, into: { collection: "notes", key: "date" } }) },
    { label: "a nonpositive token limit", connector: withRequests(model, { ...modelRequest, max_tokens: 0 }) },
  ])("rejects $label", ({ connector }) => {
    const result = capabilityDeclarationSchema.safeParse({ connectors: { example: connector } });
    expect(result.success).toBe(false);
  });

  it("accepts an empty declaration and enforces the connector and request limits", () => {
    const connectors = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`connector-${i}`, catalog]));
    const requests = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`request-${i}`, catalogRequest]));
    expect(capabilityDeclarationSchema.safeParse({ connectors: {} }).success).toBe(true);
    expect(capabilityDeclarationSchema.safeParse({ connectors: connectors(4) }).success).toBe(true);
    expect(capabilityDeclarationSchema.safeParse({ connectors: connectors(5) }).success).toBe(false);
    expect(capabilityDeclarationSchema.safeParse({ connectors: { example: { ...catalog, requests: requests(8) } } }).success).toBe(true);
    expect(capabilityDeclarationSchema.safeParse({ connectors: { example: { ...catalog, requests: requests(9) } } }).success).toBe(false);
  });
});


it("parses whole minute, hour and day intervals and bounds their duration", () => {
  const base = {
    type: "posthog", host: "us.posthog.com", project: "123",
    requests: { summary: { endpoint: "summary", into: "live/summary" } },
  };
  for (const [every, minutes] of [["1m", 1], ["9m", 9], ["10m", 10], ["1h", 60], ["1d", 1440], ["10080m", 10080], ["168h", 10080], ["7d", 10080]] as const) {
    expect(connectorIntervalMs(every)).toBe(minutes * 60_000);
    const parsed = validateCapabilityDeclaration({ connectors: { events: { ...base, every } } });
    expect(parsed.declaration.connectors?.events).toEqual({ ...base, every });
    expect(parsed.warnings.map(warning => warning.code))
      .toEqual(minutes < 10 ? ["connector_interval_short"] : []);
  }
  for (const every of ["0m", "01m", "1.5h", "10s", "1m\n", "8d", "169h", "10081m", "9".repeat(310) + "d"]) {
    expect(connectorIntervalMs(every)).toBeUndefined();
    expect(() => validateCapabilityDeclaration({ connectors: { events: { ...base, every } } })).toThrow();
  }
  expect(() => validateCapabilityDeclaration({ connectors: { events: { ...base, every: "1m", run: "self" } } })).toThrow();
});

it("accepts only explicit flat fields in personal sharing declarations", () => {
  const share = { collection: "activities", target: "scores", fields: ["sport", "day", "minutes"] };
  expect(validateCapabilityDeclaration({ db: { sharing: [share] } }).warnings).toEqual([]);
  for (const change of [{ target: "data" }, { target: "scores/other" }, { fields: ["*"] }, { fields: ["nested.key"] }, { fields: [] }]) {
    expect(capabilityDeclarationSchema.safeParse({ db: { sharing: [{ ...share, ...change }] } }).success).toBe(false);
  }
});

// A new name here is a new part of the platform. Ask the five questions in CONTRIBUTING.md before changing this list.
it("offers exactly these capabilities, alert kinds and connector types", () => {
  const every = Object.fromEntries([...dataRuntimeProtocol.capabilities, "assets", "room"].map(name => [name, name === "alerts" ? true : { one: {} }]));
  expect(usedCapabilities(every)).toEqual(["db", "user", "comments", "downloads", "alerts", "artifact", "connectors"]);
  expect(dataRuntimeProtocol.capabilities).toEqual(["db", "user", "permissions", "comments", "downloads", "alerts", "artifact", "self", "connectors"]);
  expect(ALERT_KINDS).toEqual(["timer", "group", "reminder"]);
  const types = connectorsSchema.valueType.options.flatMap(({ shape: { type } }) => "options" in type ? type.options : [...type.values]);
  expect(types).toEqual(["posthog", "anthropic", "openai", "revenuecat", "stripe", "github", "sentry", "notion", "slack", "linear", "google_docs", "http"]);
});
