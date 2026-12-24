import { createHash, randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import type { CapabilityDeclaration } from "@reslope/contracts/capabilities";
import { publicationRoutes } from "../apps/api/src/http/publication-routes";
import { runNextScheduledConnector } from "@/lib/connector-worker";
import { googleDocsCallbackPath } from "@/lib/google-docs-oauth";
import { getDataStore } from "@/lib/data/store";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertPublishToken, upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { createPublishTokenSecret, hashTokenSecret } from "@/lib/publish-token";
import { putUserSiteRole } from "./site-role";
import { __setSafeFetchTransportForTests } from "@/lib/safe-fetch";
import { mintSession } from "@/lib/session";
import { closeSiteEventsForTests } from "@/lib/site-events";
import { isolatePostgres } from "./fixtures/isolated-postgres";

const enabled = process.env.LIVE_CONNECTOR_E2E === "1";
if (enabled) isolatePostgres();
afterEach(async () => {
  __setSafeFetchTransportForTests(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeSiteEventsForTests();
  getDataStore().clearCache();
  await closeDbForTests();
});

it.runIf(enabled)("connects the owner's private Google Docs grant and refreshes until revoked or disconnected", async () => {
  const origin = "https://live-pilot.test";
  const base = origin + "/artifacts";
  const scope = "https://www.googleapis.com/auth/documents.readonly";
  const canary = "offline-google-fixture-" + randomBytes(18).toString("hex");
  const access = "access-google-fixture-" + randomBytes(18).toString("hex");
  const rotated = "rotated-google-fixture-" + randomBytes(18).toString("hex");
  const clientSecret = "fixture-client-secret-" + randomBytes(18).toString("hex");
  vi.stubEnv("RESLOPE_PUBLIC_URL", base);
  vi.stubEnv("RESLOPE_GOOGLE_DOCS_CLIENT_ID", "docs-fixture.apps.googleusercontent.com");
  vi.stubEnv("RESLOPE_GOOGLE_DOCS_CLIENT_SECRET", clientSecret);
  vi.stubEnv("RESLOPE_SECRET_KEYS", "fixture:" + "68".repeat(32));
  const app = publicationRoutes(new AbortController().signal);
  const { id: owner } = await upsertUser({ authProvider: "test", providerSubject: createId("identity"), email: "owner@source.example.test", emailVerified: true });
  const other = await upsertUser({
    authProvider: "test", providerSubject: createId("identity"), email: "next@example.test", emailVerified: true,
  });
  const cookieFor = async (user: string) => (await mintSession(new Request(origin), user)).cookie.split(";")[0];
  const ownerCookie = await cookieFor(owner);
  const anotherOwnerSession = await cookieFor(owner);
  const otherCookie = await cookieFor(other.id);
  const token = createPublishTokenSecret();
  await insertPublishToken({ id: hashTokenSecret(token), userId: owner, name: "docs publisher", createdAt: Date.now() });
  const exposed: string[] = [];
  async function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await app.request(origin + path, { method, body: JSON.stringify(body), headers: {
      origin, "content-type": "application/json", cookie: ownerCookie, ...headers,
    } });
    exposed.push(JSON.stringify([...response.headers]), await response.clone().text());
    return response;
  }
  const documentId = "1privateFixture";
  const capabilities: CapabilityDeclaration = {
    db: { rules: [{ path: "", read: "owner", write: "owner" }] },
    connectors: { notes: { type: "google_docs", every: "1h", requests: { notes: { documentId, into: "live/notes" } } } },
  };
  const publish = await request("POST", "/api/v1/artifacts", { mode: "paste", html: "<h1>Private notes</h1>", capabilities });
  expect(publish.ok, await publish.clone().text()).toBe(true);
  const { slug, versionId } = await publish.json();
  const site = "/api/v1/artifacts/" + slug;
  const endpoint = site + "/connectors/notes";
  const readStatus = async (cookie = ownerCookie) => (await request("GET", site + "/connectors", undefined, { cookie })).json();
  const start = async () => {
    const response = await request("POST", endpoint + "/google", { declarationHash: (await readStatus()).declarationHash });
    expect(response.status, await response.clone().text()).toBe(200);
    return new URL((await response.json()).authorizationUrl);
  };
  const callback = (auth: URL, params: Record<string, string> = { code: "fixture-code" }) =>
    googleDocsCallbackPath + "?" + new URLSearchParams({ state: auth.searchParams.get("state")!, ...params });

  const [siteRow] = await rbacQuery("SELECT id, tenant_id FROM sites WHERE slug=$1", [slug]);
  const siteId = String(siteRow.id);
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [String(siteRow.tenant_id), other.id]);
  await putUserSiteRole(rbacQuery, siteId, other.id, "editor", null);
  const body = { declarationHash: (await readStatus()).declarationHash };
  expect((await request("POST", endpoint + "/google", body, { cookie: otherCookie })).status).toBe(403);
  expect((await request("POST", endpoint + "/google", body, { authorization: "Bearer " + token })).status).toBe(401);
  expect((await request("POST", endpoint + "/google", body, { origin: "https://elsewhere.test" })).status).toBe(401);
  expect((await request("PUT", endpoint + "/secret", { ...body, key: canary })).status).toBe(400);

  const canceled = await start();
  const cancel = await request("GET", callback(canceled, { error: "access_denied" }));
  expect(cancel.headers.get("location")).toBe(base + "/s/" + slug + "?panel=live&google_docs=canceled");
  expect((await request("GET", callback(canceled))).status).toBe(400);

  const beforeGuest = await start();
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "member.example.test");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "on");
  const guestCallback = await request("GET", callback(beforeGuest));
  expect([400, 403]).toContain(guestCallback.status);
  expect(await rbacQuery("SELECT name FROM site_connectors WHERE site_id=$1 AND sealed IS NOT NULL", [siteId])).toEqual([]);
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "");

  const auth = await start();
  expect(auth.origin + auth.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(auth.searchParams.get("scope")).toBe(scope);
  expect(auth.searchParams.get("access_type")).toBe("offline");
  expect(auth.searchParams.get("redirect_uri")).toBe(base + googleDocsCallbackPath);
  expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
  expect((await request("GET", callback(auth), undefined, { cookie: anotherOwnerSession })).status).toBe(400);

  let exchanges = 0;
  let revoked = false;
  let documentForbidden = false;
  let content = "Private first tab\n";
  const refreshes: string[] = [];
  const documents: string[] = [];
  __setSafeFetchTransportForTests({
    lookup: async () => [{ address: "8.8.8.8" }],
    fetch: async (url, init) => {
      if (url === "https://oauth2.googleapis.com/token") {
        const form = new URLSearchParams(String(init.body));
        expect(form.get("client_secret")).toBe(clientSecret);
        if (form.get("grant_type") === "authorization_code") {
          if (form.get("code") === "missing-refresh") return Response.json({ access_token: access, token_type: "Bearer", scope });
          if (form.get("code") === "wrong-scope") return Response.json({ access_token: access, refresh_token: canary, token_type: "Bearer", scope: "email" });
          exchanges++;
          const hash = createHash("sha256").update(form.get("code_verifier")!).digest("base64url");
          if (exchanges === 1) expect(hash).toBe(auth.searchParams.get("code_challenge"));
          return Response.json({ access_token: access, refresh_token: canary, token_type: "Bearer", scope });
        }
        refreshes.push(form.get("refresh_token")!);
        if (revoked) return Response.json({ error: "invalid_grant", error_description: canary }, { status: 400 });
        return Response.json({ access_token: access, token_type: "Bearer", ...(refreshes.length === 1 && { refresh_token: rotated }) });
      }
      const target = new URL(url);
      documents.push(target.pathname);
      expect(target.origin).toBe("https://docs.googleapis.com");
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + access);
      if (documentForbidden) return Response.json({ error: "Forbidden" }, { status: 403 });
      return Response.json({ documentId, title: "Notes", tabs: [
        { documentTab: { body: { content: [{ paragraph: { elements: [{ textRun: { content } }] } }] } } },
      ] });
    },
  });
  const connected = await request("GET", callback(auth), undefined, { origin: "https://accounts.google.com" });
  expect(connected.status, await connected.clone().text()).toBe(303);
  expect(connected.headers.get("location")).toBe(base + "/s/" + slug + "?panel=live&google_docs=connected");
  expect(connected.headers.get("referrer-policy")).toBe("no-referrer");
  expect((await request("GET", callback(auth))).status).toBe(400);
  expect(exchanges).toBe(1);
  expect((await readStatus()).connectors[0]).toMatchObject({ state: "live", hint: null, addedBy: owner });
  const [stored] = await rbacQuery("SELECT sealed, wrapped_key FROM site_connectors WHERE site_id=$1", [siteId]);
  expect(Buffer.from(stored.sealed as Uint8Array).includes(canary)).toBe(false);
  expect(Buffer.from(stored.wrapped_key as Uint8Array).includes(canary)).toBe(false);

  expect(await runNextScheduledConnector()).toBe(true);
  const read = async () => (await request("GET", site + "/data/export?format=json&collection=live")).json();
  expect(await read()).toMatchObject({ documents: [{ path: "live/notes", data: { documentId, title: "Notes", text: content } }] });
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 7_200_000);
  content = "Updated text\n";
  expect(await runNextScheduledConnector()).toBe(true);
  expect(await read()).toMatchObject({ documents: [{ path: "live/notes", data: { text: content } }] });
  clock.mockReturnValue(now + 14_400_000);
  documentForbidden = true;
  expect(await runNextScheduledConnector()).toBe(true);
  expect((await readStatus()).connectors[0]).toMatchObject({ state: "live", lastResult: "failed" });
  expect(await read()).toMatchObject({ documents: [{ path: "live/notes", data: { text: content } }] });
  revoked = true;
  clock.mockReturnValue(now + 21_600_000);
  expect(await runNextScheduledConnector()).toBe(true);
  expect(refreshes).toEqual([canary, rotated, rotated, rotated]);
  expect(documents).toEqual(Array.from({ length: 3 }, () => "/v1/documents/" + documentId));
  expect((await readStatus()).connectors[0]).toMatchObject({ state: "stopped", lastResult: "key_refused" });
  expect(await runNextScheduledConnector()).toBe(false);

  for (const code of ["missing-refresh", "wrong-scope"]) {
    const invalid = callback(await start(), { code });
    expect((await request("GET", invalid)).headers.get("location")).toContain("google_docs=failed");
    expect((await request("GET", invalid)).status).toBe(400);
    expect((await readStatus()).connectors[0].state).toBe("stopped");
  }

  const pending = await start();
  expect((await request("DELETE", endpoint + "/secret", undefined, { cookie: otherCookie })).status).toBe(403);
  expect((await request("DELETE", endpoint + "/secret")).status).toBe(204);
  expect((await request("GET", callback(pending))).status).toBe(400);
  expect((await readStatus()).connectors[0]).toMatchObject({ state: "needs_key", addedBy: null });
  expect(await read()).toMatchObject({ documents: [{ path: "live/notes", data: { text: content } }] });

  const outdated = await start();
  const edited = await request("POST", site + "/edit?expected_version=" + versionId, {
    content: "<h1>Updated notes</h1>",
    capabilities: { ...capabilities, db: { rules: [{ path: "", read: "view", write: "owner" }] } },
  });
  expect(edited.ok, await edited.clone().text()).toBe(true);
  expect((await request("GET", callback(outdated))).status).toBe(400);
  expect((await request("GET", callback(await start()))).status).toBe(303);
  const transferring = await start();
  const transfer = await request("POST", site + "/ownership", { email: other.email });
  expect(transfer.ok, await transfer.clone().text()).toBe(true);
  expect((await request("GET", callback(transferring))).status).toBe(400);
  expect(await runNextScheduledConnector()).toBe(false);
  expect(await rbacQuery("SELECT reason FROM rbac_audit WHERE action='site.connector.google.disconnected' AND target_id=$1", [siteId]))
    .toContainEqual({ reason: JSON.stringify({ name: "notes", reason: "owner_transfer" }) });
  expect((await readStatus(otherCookie)).connectors[0]).toMatchObject({ state: "needs_key", addedBy: null });
  for (const secret of [canary, access, rotated, clientSecret]) expect(exposed.join("\n")).not.toContain(secret);
});

it.runIf(enabled)("publishes and refreshes approved HTTPS data without disclosing the canary", async () => {
  const origin = "https://live-pilot.test";
  const host = "metrics.example.test";
  const app = publicationRoutes(new AbortController().signal);
  const canary = "live-fixture-" + randomBytes(16).toString("hex") + "+/";
  const log = (["info", "log", "warn", "error"] as const).map(method => vi.spyOn(console, method).mockImplementation(() => {}));
  const captured: string[] = [];
  const calls: { host: string; auth: string | null }[] = [];
  let address = "8.8.8.8";
  let redirect = false;
  let count: number | string = 21;
  __setSafeFetchTransportForTests({
    lookup: async () => [{ address }],
    fetch: async (target, init) => {
      calls.push({ host: new URL(target).host, auth: new Headers(init.headers).get("x-metrics-key") });
      if (redirect) return new Response(null, { status: 302, headers: { location: "https://alternate.example.test/metrics" } });
      return Response.json({ count, discarded: canary });
    },
  });
  vi.stubEnv("RESLOPE_SECRET_KEYS", "fixture:" + "68".repeat(32));
  const owner = await upsertUser({ authProvider: "test", providerSubject: createId("identity") });
  const { cookie } = await mintSession(new Request(origin), owner.id);
  const token = createPublishTokenSecret();
  await insertPublishToken({ id: hashTokenSecret(token), userId: owner.id, name: "pilot publisher", createdAt: Date.now() });
  const request = async (method: string, path: string, body?: unknown, publisher = false) => {
    const response = await app.request(origin + path, { method, body: JSON.stringify(body), headers: {
      origin, "content-type": "application/json",
      ...(publisher ? { authorization: "Bearer " + token } : { cookie: cookie.split(";")[0] }),
    } });
    captured.push(JSON.stringify([...response.headers]));
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    if (response.headers.get("content-type")?.includes("application/zip")) {
      captured.push(...Object.entries(unzipSync(bytes)).flatMap(([name, data]) => [name, strFromU8(data)]));
    } else {
      captured.push(strFromU8(bytes));
    }
    return response;
  };
  function declaration(region: string, originHost = host): CapabilityDeclaration {
    return {
      db: { rules: [{ path: "", read: "view", write: "owner" }] },
      connectors: { metrics: { type: "http", host: originHost, auth: { header: "X-Metrics-Key" }, every: "1h",
        requests: { stats: { get: "/stats", query: { region }, into: "live/metrics", keep: ["count"] } },
      } },
    };
  }
  const publish = await request("POST", "/api/v1/artifacts", { mode: "paste", html: "<h1>Live pilot</h1>", capabilities: declaration("all") });
  expect(publish.ok, await publish.clone().text()).toBe(true);
  const { slug, versionId } = await publish.json();
  const site = "/api/v1/artifacts/" + slug;
  const endpoint = site + "/connectors/metrics";
  const readStatus = async () => (await request("GET", site + "/connectors")).json();
  const { declarationHash } = await readStatus();
  expect((await request("PUT", endpoint + "/secret", { key: canary, declarationHash, confirmedHost: host }, true)).status).toBe(401);
  expect((await request("PUT", endpoint + "/secret", { key: canary, declarationHash })).status).toBe(400);
  expect((await request("PUT", endpoint + "/secret", { key: canary, declarationHash, confirmedHost: host })).status).toBe(204);
  expect(await runNextScheduledConnector()).toBe(true);
  const readData = async () => (await request("GET", site + "/data/export?format=json&collection=live")).json();
  expect(await readData()).toMatchObject({ documents: [{ path: "live/metrics", data: { count: 21 } }] });

  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start + 7_200_000);
  redirect = true;
  expect(await runNextScheduledConnector()).toBe(true);
  expect(calls).toEqual([{ host, auth: canary }, { host, auth: canary }]);
  expect((await readStatus()).connectors[0].lastResult).toBe("failed");
  clock.mockReturnValue(start + 14_400_000);
  address = "192.0.2.1";
  redirect = false;
  expect(await runNextScheduledConnector()).toBe(true);
  expect(calls).toHaveLength(2);
  address = "8.8.8.8";

  const edited = await request("POST", site + "/edit?expected_version=" + versionId, {
    content: "<h1>Regional metrics</h1>", capabilities: declaration("eu"),
  });
  expect(edited.ok, await edited.clone().text()).toBe(true);
  const current = await readStatus();
  expect(current.connectors[0].state).toBe("needs_approval");
  expect(await runNextScheduledConnector()).toBe(false);
  const approval = { declarationHash: current.declarationHash, confirmedHost: host };
  expect((await request("POST", endpoint + "/approve", approval, true)).status).toBe(401);
  expect((await request("POST", endpoint + "/approve", { ...approval, declarationHash })).status).toBe(409);
  expect((await request("POST", endpoint + "/approve", { ...approval, confirmedHost: "wrong.example.test" })).status).toBe(400);
  expect((await request("POST", endpoint + "/approve", approval)).status).toBe(204);
  count = 31;
  expect(await runNextScheduledConnector()).toBe(true);
  expect(await readData()).toMatchObject({ documents: [{ path: "live/metrics", data: { count: 31 } }] });
  expect(calls).toEqual(Array.from({ length: 3 }, () => ({ host, auth: canary })));
  clock.mockReturnValue(start + 21_600_000);
  count = Buffer.from(canary).toString("base64");
  expect(await runNextScheduledConnector()).toBe(true);
  expect((await readStatus()).connectors[0].lastResult).toBe("failed");
  expect(await readData()).toMatchObject({ documents: [{ path: "live/metrics", data: { count: 31 } }] });

  for (const path of ["", "/versions", "/connectors", "/data", "/export?include_data=1"]) {
    expect((await request("GET", site + path)).ok).toBe(true);
  }
  const fork = await request("POST", site + "/fork", {});
  expect(fork.ok, await fork.clone().text()).toBe(true);
  const { slug: forkSlug } = await fork.json();
  const forkStatus = await (await request("GET", "/api/v1/artifacts/" + forkSlug + "/connectors")).json();
  expect(forkStatus.connectors[0]).toMatchObject({ state: "needs_key", hint: null });
  const [stored] = await rbacQuery("SELECT sealed, wrapped_key FROM site_connectors WHERE sealed IS NOT NULL");
  expect(Buffer.from(stored.sealed as Uint8Array).includes(canary)).toBe(false);
  expect(Buffer.from(stored.wrapped_key as Uint8Array).includes(canary)).toBe(false);
  const exposed = captured.join("\n") + log.flatMap(mock => mock.mock.calls.map(args => inspect(args))).join("\n");
  expect(exposed.includes(canary)).toBe(false);
  expect(exposed.includes(Buffer.from(canary).toString("base64"))).toBe(false);
});

it.runIf(enabled)("connects read-only Linear OAuth and imports paged issues on an artifact runtime refresh", async () => {
  const origin = "https://live-linear.test";
  const project = 'Orb fixture "quoted"';
  const access = "linear-fixture-access-token";
  const refresh = "linear-fixture-refresh-token";
  const rotated = "linear-fixture-rotated-token";
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_LINEAR_CLIENT_ID", "linear-fixture-client");
  vi.stubEnv("RESLOPE_LINEAR_CLIENT_SECRET", "linear-fixture-client-secret");
  vi.stubEnv("RESLOPE_SECRET_KEYS", "fixture:" + "68".repeat(32));
  const app = publicationRoutes(new AbortController().signal);
  const { id: owner } = await upsertUser({ authProvider: "test", providerSubject: createId("identity") });
  const cookieFor = async () => (await mintSession(new Request(origin), owner)).cookie.split(";")[0];
  const cookie = await cookieFor();
  const request = (method: string, path: string, body?: unknown, session = cookie) =>
    app.request(origin + path, { method, body: JSON.stringify(body), headers: {
      origin, "content-type": "application/json", cookie: session,
    } });
  const capabilities: CapabilityDeclaration = {
    db: { rules: [{ path: "", read: "view", write: "owner" }] },
    connectors: { linear: {
      type: "linear", every: "10m", run: "interact", requests: {
        project: { project, fields: ["title", "state", "assignee", "attachments.url"],
          into: { collection: "linear", key: "identifier" } },
      },
    } },
  };
  const html = `<main><button id="refresh">Refresh issues</button><ul id="issues"></ul></main>
    <script type="module">
      const db = await window.reslope.use("db");
      const live = await window.reslope.use("connectors");
      const issues = document.querySelector("#issues");
      db.collection("linear").onSnapshot(snapshot => {
        issues.replaceChildren(...snapshot.docs.map(doc => {
          const issue = doc.data();
          const row = document.createElement("li");
          row.textContent = issue.title + " — " + (issue.assignee?.name ?? "Unassigned");
          return row;
        }));
      });
      document.querySelector("#refresh").onclick = () => live.run("linear");
    </script>`;
  const published = await request("POST", "/api/v1/artifacts", { mode: "paste", html, capabilities });
  expect(published.ok, await published.clone().text()).toBe(true);
  const { slug, versionId, liveNextSteps } = await published.json();
  expect(JSON.stringify(liveNextSteps)).toContain("Connect Linear");
  const site = "/api/v1/artifacts/" + slug;
  const connector = site + "/connectors/linear";
  const status = async () => (await request("GET", site + "/connectors")).json();
  const { declarationHash } = await status();
  expect((await request("PUT", connector + "/secret", { declarationHash, key: refresh })).status).toBe(400);
  const start = await request("POST", connector + "/linear", { declarationHash });
  expect(start.status, await start.clone().text()).toBe(200);
  const auth = new URL((await start.json()).authorizationUrl);
  expect(auth.origin + auth.pathname).toBe("https://linear.app/oauth/authorize");
  expect(auth.searchParams.get("scope")).toBe("read");
  expect(auth.searchParams.get("redirect_uri")).toBe(origin + "/api/connectors/linear/callback");
  const callback = "/api/connectors/linear/callback?" + new URLSearchParams({
    state: auth.searchParams.get("state")!, code: "fixture-linear-code",
  });
  expect((await request("GET", callback, undefined, await cookieFor())).status).toBe(400);

  const cursors: (string | null)[] = [];
  const refreshes: string[] = [];
  let malformed = false;
  __setSafeFetchTransportForTests({
    lookup: async () => [{ address: "8.8.8.8" }],
    fetch: async (url, init) => {
      expect(init.method).toBe("POST");
      if (url === "https://api.linear.app/oauth/token") {
        const form = new URLSearchParams(String(init.body));
        if (form.get("grant_type") === "authorization_code") {
          const proof = createHash("sha256").update(form.get("code_verifier")!).digest("base64url");
          expect(proof).toBe(auth.searchParams.get("code_challenge"));
          return Response.json({ access_token: access, refresh_token: refresh, token_type: "Bearer", scope: "read" });
        }
        refreshes.push(form.get("refresh_token")!);
        return Response.json({ access_token: access, refresh_token: rotated, token_type: "Bearer", scope: "read" });
      }
      expect(url).toBe("https://api.linear.app/graphql");
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer " + access);
      const { query, variables } = JSON.parse(String(init.body));
      expect(query).not.toContain(project);
      if (variables.name) {
        expect(variables.name).toBe(project);
        return Response.json({ data: { projects: { nodes: [{ id: "project-fixture" }], pageInfo: { hasNextPage: false } } } });
      }
      expect(variables.projectId).toBe("project-fixture");
      cursors.push(variables.after);
      const second = Boolean(variables.after);
      if (second && malformed) return Response.json({ errors: [{ message: "Rate limited" }] });
      return Response.json({ data: { issues: {
        nodes: [{ identifier: second ? "ORB-2" : "ORB-1", title: malformed ? "Do not import" : second ? "Second" : "First",
          assignee: second ? null : { name: "Casey" }, state: { name: "Open", type: "unstarted" },
          attachments: { nodes: [{ url: "https://example.test/pull/1" }] } }],
        pageInfo: { hasNextPage: !second, endCursor: second ? null : "next-page" },
      } } });
    },
  });
  const connected = await request("GET", callback);
  expect(connected.status, await connected.clone().text()).toBe(303);
  expect(connected.headers.get("location")).toContain("__artifact_linear_oauth=connected");
  expect((await request("GET", callback)).status).toBe(400);
  const runtime = () => request("POST", site + "/data/runtime?version_id=" + versionId,
    { action: "connector_run", name: "linear" });
  const refreshed = await runtime();
  expect(refreshed.ok, await refreshed.clone().text()).toBe(true);
  expect(cursors).toEqual([null, "next-page"]);
  const data = async () => (await request("GET", site + "/data/export?format=json&collection=linear")).json();
  expect(await data()).toMatchObject({ documents: [
    { path: "linear/ORB-1", data: { title: "First", assignee: { name: "Casey" }, fetchedAt: expect.any(String) } },
    { path: "linear/ORB-2", data: { title: "Second", assignee: null } },
  ] });
  malformed = true;
  await rbacQuery("UPDATE site_connectors SET manual_run_at=NULL WHERE name=$1", ["linear"]);
  expect((await runtime()).status).toBe(502);
  expect(refreshes).toEqual([refresh, rotated]);
  expect((await data()).documents[0].data.title).toBe("First");
});
