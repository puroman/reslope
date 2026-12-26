import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp } from "@/lib/mcp/transport";
import { SCOPE_READ, SCOPE_WRITE } from "@/lib/delegation/scopes";
import { createPublishTokenSecret, hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { putUserSiteRole } from "./site-role";
import { createServer, type IncomingMessage } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { run as runCli } from "../cli/src/cli";
import { ReslopeClient } from "../cli/src/client";
import { runConnector } from "@/lib/application/connector-runner";
import { runNextScheduledConnector, startConnectorWorker } from "@/lib/connector-worker";
import { getDataStore } from "@/lib/data/store";
import * as db from "@/lib/db";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertOauthTokens, insertPublishToken, upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { mintSession } from "@/lib/session";
import { closeSiteEventsForTests } from "@/lib/site-events";
import { createSite, editSite } from "@/lib/sites";
import { isolatePostgres } from "./fixtures/isolated-postgres";
import daily from "./fixtures/live/posthog-daily.json";

isolatePostgres();
beforeEach(async () => { await rbacQuery("DELETE FROM site_connectors"); });
afterEach(async () => {
  __setSafeFetchTransportForTests(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeSiteEventsForTests();
  getDataStore().clearCache();
  await closeDbForTests();
});

const origin = "https://connector-runner.test";
const app = publicationRoutes(new AbortController().signal);
const key = "fixture-posthog-key-abcd";
const runPath = (name = "events") => "/connectors/" + name + "/run";
const secretPath = (name = "events") => "/connectors/" + name + "/secret";
const events = {
  type: "posthog", host: "us.posthog.com", project: "123", every: "1h",
  requests: {
    daily: { endpoint: "daily", variables: { region: "EU" }, into: { collection: "periods", key: "date" } },
    summary: { endpoint: "summary", into: "meta/current" },
  },
} as const;
const capabilities = {
  db: { rules: [{ path: "", read: "view", write: "owner" }] },
  connectors: { events, other: { ...events, host: "eu.posthog.com", every: "1d" } },
} satisfies CapabilityDeclaration;

async function fixture(declaration: CapabilityDeclaration = capabilities, html = "Connectors") {
  vi.stubEnv("RESLOPE_SECRET_KEYS", "active:" + "38".repeat(32));
  const owner = await upsertUser({ authProvider: "test", providerSubject: createId("identity") });
  const { cookie } = await mintSession(new Request(origin), owner.id);
  const { site } = await createSite({ mode: "paste", html, capabilities: declaration }, { ownerId: owner.id });
  const request = async (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
    app.request(origin + "/api/v1/artifacts/" + site.slug + path, {
      method,
      headers: { origin, cookie: cookie.split(";")[0], "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const readStatus = async () => (await request("GET", "/connectors")).json();
  const { declarationHash } = await readStatus();
  const saveKey = async (name?: string) => {
    expect((await request("PUT", secretPath(name), { key, declarationHash })).status).toBe(204);
  };
  return { site, owner, request, readStatus, saveKey };
}

const model = {
  type: "openai", every: "1h",
  requests: { summary: {
    model: "synthetic", prompt: "Summarize the latest count.", inputs: ["raw/metrics"], max_tokens: 256, into: "live/summary",
  } },
} satisfies NonNullable<CapabilityDeclaration["connectors"]>[string];

it("runs a model on demand, keeps the daily budget across key replacement and resets at midnight", async () => {
  const f = await fixture({ db: capabilities.db, connectors: { model } });
  await f.saveKey("model");
  await getDataStore().write(f.site.id, { writes: [{ action: "set", path: "raw/metrics", data: { count: 42 } }] });
  const start = Date.parse("2026-12-07T14:00:00Z");
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  await withProvider(() => ({ body: { choices: [{ message: { content: "The count is 42." } }] } }), async requests => {
    expect((await f.request("POST", runPath("model"))).status).toBe(200);
    expect(requests[0].body).toMatchObject({
      max_completion_tokens: 256, messages: [{ role: "user", content: expect.stringContaining('{"raw/metrics":{"count":42}}') }],
    });
    expect(await getDataStore().get(f.site.id, "live/summary")).toMatchObject({
      data: { text: "The count is 42.", fetchedAt: new Date(start).toISOString() }, updated_by: "connector",
    });
    await rbacQuery("UPDATE connector_model_usage SET calls=50 WHERE site_id=$1", [f.site.id]);
    await f.saveKey("model");
    clock.mockReturnValue(start + 60_000);
    const paused = await f.request("POST", runPath("model"));
    expect(paused.status).toBe(409);
    expect(await paused.json()).toMatchObject({ code: "budget_paused", fetchedAt: new Date(start + 60_000).toISOString() });
    expect((await f.readStatus()).connectors[0]).toMatchObject({ lastResult: "budget_paused", state: "live", lastTrigger: "owner" });
    expect(await runNextScheduledConnector()).toBe(false);
    expect(requests).toHaveLength(1);
    await rbacQuery("UPDATE connector_model_usage SET calls=1, tokens=200000 WHERE site_id=$1", [f.site.id]);
    await f.saveKey("model");
    expect(await runNextScheduledConnector()).toBe(true);
    expect((await f.readStatus()).connectors[0].lastResult).toBe("budget_paused");
    expect(requests).toHaveLength(1);
    clock.mockReturnValue(Date.parse("2026-12-08T00:01:00Z"));
    expect(await runNextScheduledConnector()).toBe(true);
    expect(requests).toHaveLength(2);
    expect(await rbacQuery("SELECT day, calls FROM connector_model_usage WHERE site_id=$1", [f.site.id]))
      .toEqual([{ day: "2026-12-08", calls: 1 }]);
  });
});

it("blocks model requests with restricted inputs and requires approval after the data rules change", async () => {
  const db = { rules: [...capabilities.db.rules, { path: "raw", read: "owner" as const }] };
  const f = await fixture({ db, connectors: { model } });
  await f.saveKey("model");
  await getDataStore().write(f.site.id, { writes: [{ action: "set", path: "raw/metrics", data: { restricted: true } }] });
  await withProvider(() => ({ body: {} }), async requests => {
    expect(await runConnector(f.site.slug, "model", "schedule")).toMatchObject({ code: "failed" });
    expect(requests).toHaveLength(0);
    await editSite(f.site.slug, { content: "Updated rules", capabilities: { db: capabilities.db, connectors: { model } } },
      { actor: { kind: "user", userId: f.owner.id, anonId: null }, method: "api", ip: null, userAgent: null });
    expect((await f.readStatus()).connectors[0].state).toBe("needs_approval");
    expect(await runConnector(f.site.slug, "model", "schedule")).toEqual({ code: "needs_approval" });
    expect(requests).toHaveLength(0);
  });
});

type ProviderRequest = { path: string; method?: string; authorization?: string; body: unknown };

async function withProvider(
  reply: (request: ProviderRequest) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>,
  test: (requests: ProviderRequest[]) => Promise<void>,
) {
  const requests: ProviderRequest[] = [];
  async function receive(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = {
      path: req.url!, method: req.method, authorization: req.headers.authorization,
      body: JSON.parse(Buffer.concat(chunks).toString()),
    };
    requests.push(request);
    return reply(request);
  }
  const server = createServer((req, res) => {
    void receive(req).then(({ status = 200, body }) => {
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    }, () => res.writeHead(500).end());
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  __setSafeFetchTransportForTests({
    lookup: async () => [{ address: "8.8.8.8" }],
    fetch: (target, init) => fetch("http://127.0.0.1:" + port + new URL(target).pathname, init),
  });
  try {
    await test(requests);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

it("runs saved endpoints with variables and refreshes documents on identical answers", async () => {
  const f = await fixture();
  await f.saveKey();
  await f.saveKey("other");
  const start = Date.now();
  const clock = vi.spyOn(Date, "now");
  const summary = { columns: ["country"], results: [["USA"]] };
  await withProvider(request => ({ body: request.path.endsWith("/daily/run") ? daily : summary }), async requests => {
    for (const minute of [0, 1]) {
      const now = start + minute * 60_000;
      clock.mockReturnValue(now);
      const fetchedAt = new Date(now).toISOString();
      for (const name of ["events", "other"]) {
        const response = await f.request("POST", runPath(name));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ code: "ok", fetchedAt });
      }
      expect(await getDataStore().get(f.site.id, "periods/2026-12-05")).toMatchObject({
        data: { date: "2026-12-05", visitors: 142, conversion_rate: 0.12, fetchedAt }, updated_by: "connector",
      });
      expect(await getDataStore().get(f.site.id, "periods/2026-12-06")).toMatchObject({
        data: { date: "2026-12-06", visitors: 158, conversion_rate: null, fetchedAt },
      });
      expect(await getDataStore().get(f.site.id, "meta/current")).toMatchObject({ data: { ...summary, fetchedAt } });
      expect((await f.readStatus()).connectors[0]).toMatchObject({ state: "live", lastResult: "ok", lastRunAt: now, lastTrigger: "owner" });
      const limited = await f.request("POST", runPath());
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("60");
    }
    expect(requests).toEqual([0, 1, 2, 3].flatMap(() => [
      { path: "/api/environments/123/endpoints/daily/run", method: "POST", authorization: "Bearer " + key,
        body: { variables: { region: "EU" }, refresh: "force" } },
      { path: "/api/environments/123/endpoints/summary/run", method: "POST", authorization: "Bearer " + key,
        body: { variables: {}, refresh: "force" } },
    ]));
  });
});

it.each([401, 403])("stops immediately on HTTP %s and keeps provider error bodies out of status", async status => {
  const f = await fixture();
  await f.saveKey();
  await withProvider(() => ({ status, body: { detail: "provider-private-detail", key } }), async requests => {
    const response = await f.request("POST", runPath());
    expect(response.status).toBe(502);
    const connector = (await f.readStatus()).connectors[0];
    expect(connector).toMatchObject({ state: "stopped", lastResult: "key_refused", stoppedReason: "Provider refused the connector key." });
    expect(JSON.stringify(connector) + await response.text()).not.toMatch(/provider-private-detail|fixture-posthog-key/);
    expect((await f.request("POST", runPath())).status).toBe(409);
    expect(requests).toHaveLength(1);
    expect(await getDataStore().get(f.site.id, "meta/current")).toBeNull();
  });
});

it("stops after five consecutive failures and resets the count after success", async () => {
  const f = await fixture();
  await f.saveKey();
  let body: unknown = { columns: ["date"], results: [["invalid/row/key"]] };
  await withProvider(() => ({ body }), async requests => {
    const start = Date.now();
    let attempt = 0;
    const clock = vi.spyOn(Date, "now");
    const run = () => {
      clock.mockReturnValue(start + attempt++ * 3_660_000);
      return runConnector(f.site.slug, "events", "schedule");
    };
    expect(await run()).toMatchObject({ code: "failed" });
    body = daily;
    expect(await run()).toMatchObject({ code: "ok" });
    body = { columns: ["date"], results: [[null]] };
    for (let failures = 1; failures <= 5; failures++) {
      expect(await run()).toMatchObject({ code: "failed" });
      const [row] = await rbacQuery("SELECT state, failures FROM site_connectors WHERE site_id=$1", [f.site.id]);
      expect(row).toMatchObject({ failures, state: failures === 5 ? "stopped" : "live" });
    }
    expect(await run()).toMatchObject({ code: "stopped" });
    expect(requests).toHaveLength(8);
  });
});

it("refuses without a stored key or approval for the current declaration", async () => {
  const f = await fixture();
  await withProvider(() => ({ body: daily }), async requests => {
    expect((await f.request("POST", runPath())).status).toBe(409);
    await f.saveKey();
    expect(await runConnector("missing-site", "events", "schedule")).toMatchObject({ code: "not_found" });
    await editSite(f.site.slug, {
      content: "new declaration",
      capabilities: { ...capabilities, connectors: { ...capabilities.connectors, events: { ...events, project: "456" } } },
    }, { actor: { kind: "user", userId: f.owner.id, anonId: null }, method: "api", ip: null, userAgent: null });
    await rbacQuery("UPDATE site_connectors SET state='live' WHERE site_id=$1", [f.site.id]);
    expect(await runConnector(f.site.slug, "events", "schedule")).toMatchObject({ code: "needs_approval" });
    expect(requests).toHaveLength(0);
  });
});

it("discards a superseded run and does not count it against the replacement key", async () => {
  const f = await fixture();
  await f.saveKey();
  await f.saveKey("other");
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  let sendResponse!: () => void;
  const responseReady = new Promise<void>(resolve => { sendResponse = resolve; });
  await withProvider(async () => {
    markStarted();
    await responseReady;
    return { status: 403, body: { detail: "old key refused" } };
  }, async requests => {
    const pending = f.request("POST", runPath());
    try {
      await Promise.race([started, pending.then(response => {
        throw new Error("Run ended before reaching the provider: " + response.status);
      })]);
      expect((await f.request("POST", runPath())).status).toBe(429);
      const { declarationHash } = await f.readStatus();
      expect((await f.request("PUT", secretPath(), { key: "example-connector-5678", declarationHash })).status).toBe(204);
    } finally {
      sendResponse();
    }
    expect((await pending).status).toBe(409);
    expect((await f.readStatus()).connectors[0]).toMatchObject({ state: "live", lastResult: null, hint: "5678" });
    expect(requests).toHaveLength(1);
  });
});

it("runs only due connectors, once across workers, and skips missed intervals", async () => {
  const f = await fixture();
  await f.saveKey();
  const hour = 60 * 60_000;
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  await rbacQuery("UPDATE site_connectors SET next_run_at=$2 WHERE site_id=$1", [f.site.id, new Date(start - 72 * hour).toISOString()]);
  async function nextRun(name: string) {
    const [row] = await rbacQuery("SELECT next_run_at FROM site_connectors WHERE site_id=$1 AND name=$2", [f.site.id, name]);
    return new Date(row.next_run_at as Date | string).getTime();
  }

  await withProvider(() => ({ body: daily }), async requests => {
    expect((await Promise.all([runNextScheduledConnector(), runNextScheduledConnector()])).sort()).toEqual([false, true]);
    expect(requests).toHaveLength(2);
    expect(await nextRun("events")).toBeGreaterThanOrEqual(start + hour);
    expect(await nextRun("events")).toBeLessThan(start + hour + 60_000);

    await f.saveKey("other");
    expect(await runNextScheduledConnector()).toBe(true);
    expect(await nextRun("other")).toBeGreaterThanOrEqual(start + 24 * hour);
    expect(await nextRun("other")).toBeLessThan(start + 24 * hour + 60_000);
    expect(await runNextScheduledConnector()).toBe(false);
    expect(requests).toHaveLength(4);

    clock.mockReturnValue(start + hour + 60_000);
    expect(await runNextScheduledConnector()).toBe(true);
    expect(await runNextScheduledConnector()).toBe(false);
    expect(requests).toHaveLength(6);
  });
});

it("processes due connectors from different artifacts in the same worker tick", async () => {
  const first = await fixture();
  const second = await fixture();
  await first.saveKey();
  await second.saveKey();

  await withProvider(() => ({ body: daily }), async requests => {
    const worker = startConnectorWorker();
    try {
      await vi.waitFor(async () => {
        for (const artifact of [first, second]) {
          expect((await artifact.readStatus()).connectors[0].lastResult).toBe("ok");
        }
      }, { timeout: 10_000 });
      expect(requests).toHaveLength(4);
    } finally {
      await worker.stop();
    }
  });
});

it("schedules a 1m connector for the next minute plus at most six seconds, without catching up", async () => {
  const f = await fixture({ ...capabilities, connectors: { events: { ...events, every: "1m" } } });
  await f.saveKey();
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  await withProvider(() => ({ body: daily }), async requests => {
    expect(await runNextScheduledConnector()).toBe(true);
    const { nextRunAt, lastTrigger } = (await f.readStatus()).connectors[0];
    expect(lastTrigger).toBe("schedule");
    expect(nextRunAt).toBeGreaterThanOrEqual(start + 60_000);
    expect(nextRunAt).toBeLessThan(start + 66_000);
    clock.mockReturnValue(nextRunAt - 1);
    expect(await runNextScheduledConnector()).toBe(false);
    clock.mockReturnValue(nextRunAt);
    expect(await runNextScheduledConnector()).toBe(true);
    expect(await runNextScheduledConnector()).toBe(false);
    expect(requests).toHaveLength(4);
  });
});

it.each(["upcoming", "during scan"])("wakes between polls for a deadline %s", async timing => {
  const f = await fixture({ ...capabilities, connectors: { events: { ...events, every: "1m" } } });
  await f.saveKey();
  const due = new Date(Date.now() + (timing === "upcoming" ? 1200 : 0)).toISOString();
  await rbacQuery("UPDATE site_connectors SET next_run_at=$2 WHERE site_id=$1", [f.site.id, due]);
  await withProvider(() => ({ body: daily }), async requests => {
    // The first scan starts before the deadline and returns after it.
    if (timing === "during scan") vi.spyOn(Date, "now").mockReturnValueOnce(Date.parse(due) - 1);
    const worker = startConnectorWorker();
    try {
      await vi.waitFor(() => expect(requests).toHaveLength(2), { timeout: 10_000 });
    } finally {
      await worker.stop();
    }
    expect((await f.readStatus()).connectors[0]).toMatchObject({ lastTrigger: "schedule", lastResult: "ok" });
  });
});

it("authorizes editors, publish tokens and MCP OAuth and shares the manual limit with the page", async () => {
  const f = await fixture({
    ...capabilities,
    connectors: { ...capabilities.connectors, publicRefresh: { ...events, run: "view" } },
  }, "x".repeat(2 * 1024 * 1024 + 1));
  for (const name of ["events", "other", "publicRefresh"]) await f.saveKey(name);
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [f.site.id]);
  const editor = await upsertUser({ authProvider: "test", providerSubject: createId("editor") });
  const viewer = await upsertUser({ authProvider: "test", providerSubject: createId("viewer") });
  await putUserSiteRole(rbacQuery, f.site.id, editor.id, "editor", f.owner.id);
  await putUserSiteRole(rbacQuery, f.site.id, viewer.id, "viewer", f.owner.id);
  const cookie = async (id: string) => (await mintSession(new Request(origin), id)).cookie.split(";")[0];
  const editorCookie = await cookie(editor.id);
  const viewerCookie = await cookie(viewer.id);
  const personal = createPublishTokenSecret();
  const oauth = OAUTH_ACCESS_TOKEN_PREFIX + createId("mcp");
  const readOnly = OAUTH_ACCESS_TOKEN_PREFIX + createId("mcp");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  await insertPublishToken({ id: hashTokenSecret(personal), userId: editor.id, name: "publish", createdAt: now });
  await insertOauthTokens([oauth, readOnly].map(token => ({
    id: hashTokenSecret(token), kind: "access", grantId: createId("grant"), userId: editor.id,
    clientId: "test", clientName: "test", scope: token === oauth ? `${SCOPE_READ} ${SCOPE_WRITE}` : SCOPE_READ,
    resource: origin + "/mcp", grantCreatedAt: now, createdAt: now, expiresAt: now + 600_000,
    absoluteExpiresAt: now + 600_000, lastUsedAt: null, revokedAt: null,
  })));
  vi.stubEnv("RESLOPE_TOKEN", personal);
  const cli = async (operation: string, ...args: string[]) => {
    const output: string[] = [];
    const errors: string[] = [];
    const code = await runCli(["--base", origin, "--json", "connectors", operation, "--", f.site.slug, ...args], {
      out: line => output.push(line), err: line => errors.push(line), stdin: async () => "",
    }, (baseUrl, token) => new ReslopeClient({ baseUrl, token, fetch: (url, init) => {
      const headers = new Headers(init?.headers);
      headers.delete("origin");
      return Promise.resolve(app.request(String(url), { ...init, headers }));
    } }));
    expect(code, errors.join("\n")).toBe(0);
    return JSON.parse(output.join("\n"));
  };
  const name = "events";
  const runtime = (body: unknown, headers?: Record<string, string>) =>
    f.request("POST", "/data/runtime?version_id=" + f.site.currentVersionId, body, headers);
  const pageRun = (target: string, cookie: string, headers = {}) => runtime({ action: "connector_run", name: target }, { cookie, ...headers });
  const client = new Client({ name: "Live tests", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(origin + "/mcp"), {
    requestInit: { headers: { authorization: "Bearer " + oauth } },
    fetch: async (url, init) => mcp(new Request(url, init)),
  });
  await client.connect(transport);
  try {
    await withProvider(() => ({ body: daily }), async requests => {
      expect((await f.request("POST", runPath(), undefined, { cookie: viewerCookie })).status).toBe(403);
      expect((await f.request("POST", runPath(), undefined, { cookie: "" })).status).toBe(403);
      expect((await f.request("POST", runPath(), undefined, { cookie: editorCookie, origin: "null" })).status).toBe(401);
      expect((await f.request("POST", runPath(), undefined, { cookie: "", authorization: "Bearer " + readOnly })).status).toBe(403);
      expect((await pageRun("publicRefresh", "")).status).toBe(403);
      const transaction = vi.spyOn(db, "rbacTransaction");
      expect((await pageRun(name, viewerCookie)).status).toBe(403);
      expect(transaction).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);

      for (const authorization of ["Bearer unknown", "bearer unknown"]) expect((await pageRun("publicRefresh", viewerCookie, { authorization })).status).toBe(403);
      // As a browser does it behind a proxy that asks for a password.
      expect((await pageRun("publicRefresh", viewerCookie, { authorization: "Basic " + btoa("office:door") })).status).toBe(200);
      expect(transaction).toHaveBeenCalled();
      expect((await f.request("POST", runPath(), undefined, { cookie: editorCookie })).status).toBe(200);
      transaction.mockClear();
      const throttled = await pageRun(name, editorCookie);
      expect(throttled.status).toBe(429);
      expect(throttled.headers.get("retry-after")).toBe("60");
      expect(transaction).not.toHaveBeenCalled();
      transaction.mockRestore();
      expect(await cli("run", "other")).toEqual({ code: "ok", fetchedAt: new Date(now).toISOString() });
      clock.mockReturnValue(now + 60_000);
      const run = await client.callTool({ name: "reslope_connector_run", arguments: { slug: f.site.slug, name } });
      expect(run.isError).toBeFalsy();
      expect(run.content).toEqual([{ type: "text", text: JSON.stringify({ code: "ok", fetchedAt: new Date(now + 60_000).toISOString() }) }]);
      const status = await client.callTool({ name: "reslope_connector_status", arguments: { slug: f.site.slug } });
      expect(status.isError).toBeFalsy();
      const pageStatus = await (await runtime({ action: "connector_status" }, { cookie: viewerCookie })).json();
      expect(pageStatus.connectors).toEqual(expect.arrayContaining([
        expect.objectContaining({ name, lastTrigger: "agent", lastRunAt: now + 60_000, lastResult: "ok", nextRunAt: expect.any(Number) }),
        expect.objectContaining({ name: "publicRefresh", lastTrigger: "page" }),
      ]));
      expect(await cli("status")).toEqual(pageStatus);
      expect(JSON.stringify(status.content) + JSON.stringify(pageStatus)).not.toMatch(/hint|abcd|requests|declarationHash/);
      expect(requests).toHaveLength(8);
      const replacement = { ...capabilities, connectors: { events: { ...events, every: "10m" } } };
      const updateArgs = { slug: f.site.slug, expected_version: f.site.currentVersionId, capabilities: replacement };
      const operationKey = "live-capabilities-test";
      const update = await client.callTool({ name: "reslope_update", arguments: { ...updateArgs, operation_key: operationKey } });
      expect(update.isError, JSON.stringify(update.content)).toBeFalsy();
      const replay = await app.request(origin + "/api/v1/publications", {
        method: "POST",
        headers: { "idempotency-key": operationKey, authorization: "Bearer " + personal, "content-type": "application/json" },
        body: JSON.stringify(updateArgs),
      });
      expect(replay.status).toBe(200);
      const [receipt] = update.content as { text: string }[];
      expect(await replay.json()).toMatchObject({ versionId: JSON.parse(receipt.text).versionId });
      expect((await f.readStatus()).connectors).toMatchObject([
        { name, state: "needs_approval", declaration: { every: "10m" } },
      ]);
    });
  } finally {
    await client.close();
  }
});
