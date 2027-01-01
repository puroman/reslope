import { __resetStorageForTests } from "@/lib/storage";
import { deviceStart, deviceApprove, devicePoll } from "@/lib/application/identity/linked-accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { insertSite } from "./fixtures/stored";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSite } from "@/lib/db-sites";
import { mintSession } from "@/lib/session";
import { config } from "@/lib/config";
import {
  __setAnalyticsSinkForTests, analyticsEnabled, captureEvent, captureMcpMessage, identifiable,
  normalizeApiRoute, requestSource, type AnalyticsSink,
} from "@/lib/product-analytics";
import { apiRequest } from "@/lib/mcp/api";
import { logShareView, logSiteOpen } from "@/lib/share";
import { scrubEvent, scrubUrl } from "@reslope/ui/analytics/posthog";
import { scrubEvent as scrubMountedEvent } from "@reslope/ui/analytics/posthog";
import { POST as createSitePOST } from "@/lib/application/site-collection";
import { DELETE as deleteSiteDELETE, GET as readSiteGET } from "@/lib/application/site";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import type { Session } from "@/lib/types";

const ORIGIN = "http://test.local";
const KEY = "phc_testProjectKey123";
const dirs: string[] = [];

type Captured = { distinctId: string; event: string; properties: Record<string, unknown> };
function recorder() {
  const events: Captured[] = [];
  const people: { distinctId: string; properties: Record<string, unknown> }[] = [];
  const sink: AnalyticsSink = { capture: (m) => events.push(m), identify: (m) => people.push(m) };
  return { sink, events, people, named: (name: string) => events.filter((e) => e.event === name) };
}

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "reslope-posthog-"));
  dirs.push(dir);
  process.env.RESLOPE_DATA_DIR = dir;
});
afterEach(async () => {
  __setAnalyticsSinkForTests(null);
  await closeDbForTests();
  __resetStorageForTests();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  for (const name of ["RESLOPE_DATA_DIR", "RESLOPE_POSTHOG_KEY", "RESLOPE_POSTHOG_HOST", "RESLOPE_POSTHOG_IDENTIFY_DOMAINS"]) delete process.env[name];
});

function post(path: string, init: { headers?: Record<string, string>; body?: unknown } = {}): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

async function deviceToken(email = "dev@team.test") {
  const start = await (await deviceStart(post("/api/v1/device/start"))).json();
  const user = await upsertUser({ authProvider: "t", providerSubject: email, email, emailVerified: true, displayName: "Dev Person" });
  const { cookie } = await mintSession(new Request(`${ORIGIN}/`), user.id);
  const approve = await deviceApprove(post("/api/v1/device/approve", { headers: { origin: ORIGIN, cookie: cookie.split(";")[0] }, body: { user_code: start.user_code } }));
  expect(approve.status).toBe(200);
  const redeemed = await (await devicePoll(post("/api/v1/device/poll", { body: { device_code: start.device_code } }))).json();
  return { userId: user.id, token: redeemed.token as string };
}

const PAGE = "<!doctype html><html><head><title>t</title></head><body>SECRET-CONTENT</body></html>";

describe("off unless configured", () => {
  it("sends nothing without a key, even with a sink installed", async () => {
    const rec = recorder();
    __setAnalyticsSinkForTests(rec.sink);
    expect(analyticsEnabled()).toBe(false);
    captureEvent("artifact_viewed", { userId: "u1" });
    const res = await createSitePOST(post("/api/v1/artifacts", { body: { mode: "paste", html: PAGE, title: "quiet" } }));
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(rec.events).toEqual([]);
  });

  it("refuses a personal API key and keeps the EU host by default", () => {
    process.env.RESLOPE_POSTHOG_KEY = "phx_personalSecret";
    expect(config.posthogKey).toBe("");
    process.env.RESLOPE_POSTHOG_KEY = KEY;
    expect(config.posthogKey).toBe(KEY);
    expect(config.posthogHost).toBe("https://eu.i.posthog.com");
    process.env.RESLOPE_POSTHOG_HOST = "http://evil.example";
    expect(config.posthogHost).toBe("https://eu.i.posthog.com");
    process.env.RESLOPE_POSTHOG_HOST = "https://us.i.posthog.com/";
    expect(config.posthogHost).toBe("https://us.i.posthog.com");
  });
});

describe("source tagging", () => {
  const req = (headers: Record<string, string>, path = "/api/v1/artifacts") => new Request(`${ORIGIN}${path}`, { headers });
  it("labels each door", () => {
    expect(requestSource(req({ cookie: "reslope_session=abc", "user-agent": "Mozilla/5.0" }))).toMatchObject({ source: "web", auth: "session", client: "browser" });
    expect(requestSource(req({}))).toMatchObject({ source: "web", auth: "anonymous" });
    expect(requestSource(req({ authorization: "Bearer ahp_x", "user-agent": "node" }))).toMatchObject({ source: "cli", auth: "publish_token", client: "script" });
    expect(requestSource(req({ authorization: "Bearer aho_x" }))).toMatchObject({ source: "api", auth: "oauth_token" });
    expect(requestSource(req({ authorization: "Bearer operator-secret" }))).toMatchObject({ source: "api", auth: "admin_token" });
    expect(requestSource(req({ authorization: "Bearer ahp_x" }, "/mcp"))).toMatchObject({ source: "mcp", auth: "publish_token" });
  });

  it("an MCP tool's in-process API dispatch stays mcp, not cli", () => {
    const mcp = new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { authorization: "Bearer ahp_x", host: "test.local" } });
    expect(requestSource(apiRequest(mcp, "/api/v1/artifacts", "POST", "{}")).source).toBe("mcp");
  });

  it("a token publish is one cli event for the person, with shape but no content", async () => {
    process.env.RESLOPE_POSTHOG_KEY = KEY;
    const rec = recorder();
    __setAnalyticsSinkForTests(rec.sink);
    const { userId, token } = await deviceToken();
    await vi.waitFor(() => expect(rec.named("cli_device_approved")).toHaveLength(1));
    expect(rec.named("cli_device_approved")[0]).toMatchObject({ distinctId: userId, properties: { source: "web", auth: "session" } });

    const res = await createSitePOST(post("/api/v1/artifacts", { headers: { authorization: `Bearer ${token}` }, body: { mode: "paste", html: PAGE, title: "Quarterly" } }));
    expect(res.status).toBe(200);
    const { slug } = await res.json();
    await vi.waitFor(() => expect(rec.named("artifact_published")).toHaveLength(1));
    const [published] = rec.named("artifact_published");
    expect(published.distinctId).toBe(userId);
    expect(published.properties).toMatchObject({ source: "cli", auth: "publish_token", slug, title: "Quarterly", kind: "single", owner_id: userId, signed_in: true, version_source: "upload" });
    expect(rec.named("api_request")).toContainEqual(expect.objectContaining({ distinctId: userId, properties: expect.objectContaining({ route: "/api/v1/artifacts", method: "POST", source: "cli" }) }));
    const gone = await deleteSiteDELETE(new Request(`${ORIGIN}/api/v1/artifacts/${slug}`, { method: "DELETE", headers: { authorization: `Bearer ${token}`, origin: ORIGIN } }), { params: Promise.resolve({ slug }) });
    expect(gone.status).toBe(200);
    await vi.waitFor(() => expect(rec.named("artifact_deleted")).toHaveLength(1));
    expect(rec.named("artifact_deleted")[0]).toMatchObject({ distinctId: userId, properties: { slug, source: "cli" } });
    const wire = JSON.stringify(rec.events);
    expect(wire).not.toContain("SECRET-CONTENT");
    expect(wire).not.toContain(token);
  });
});

describe("who is named", () => {
  it("only verified accounts in an allowlisted domain get email and name", async () => {
    expect(identifiable({ email: "a@team.test", emailVerified: true })).toBe(false); // no allowlist
    process.env.RESLOPE_POSTHOG_IDENTIFY_DOMAINS = "team.test";
    expect(identifiable({ email: "a@team.test", emailVerified: true })).toBe(true);
    expect(identifiable({ email: "a@eng.team.test", emailVerified: true })).toBe(true);
    expect(identifiable({ email: "a@team.test", emailVerified: false })).toBe(false);
    expect(identifiable({ email: "a@other.test", emailVerified: true })).toBe(false);

    process.env.RESLOPE_POSTHOG_KEY = KEY;
    const rec = recorder();
    __setAnalyticsSinkForTests(rec.sink);
    const insider = await upsertUser({ authProvider: "t", providerSubject: "in", email: "In@Team.test", emailVerified: true, displayName: "Insider" });
    const outsider = await upsertUser({ authProvider: "t", providerSubject: "out", email: "x@other.test", emailVerified: true, displayName: "Outsider" });
    captureEvent("user_signed_in", { userId: insider.id });
    captureEvent("user_signed_in", { userId: outsider.id });
    await vi.waitFor(() => expect(rec.named("user_signed_in")).toHaveLength(2));
    expect(rec.people).toEqual([{ distinctId: insider.id, properties: { $set: { email: "in@team.test", name: "Insider" } } }]);
    expect(JSON.stringify(rec.events)).not.toContain("other.test");
  });
});

describe("artifact views", () => {
  const SITE = "ph_view_site";
  const reader = (headers: Record<string, string> = {}) => new Request(`${ORIGIN}/s/ph-view`, { headers: { "x-real-ip": "203.0.113.7", "user-agent": "Mozilla/5.0 (reader)", ...headers } });

  it("captures one event per artifact opening while metadata reads and privacy signals stay untracked", async () => {
    process.env.RESLOPE_POSTHOG_KEY = KEY;
    const rec = recorder();
    __setAnalyticsSinkForTests(rec.sink);
    const publication = await createSitePOST(new Request(`${ORIGIN}/api/v1/artifacts`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "paste", html: "<p>RAW-READER-CONTENT</p>", title: "Reader audit" }),
    }));
    expect(publication.status).toBe(200);
    const { slug, versionId } = await publication.json();
    const params = { params: Promise.resolve({ slug }) };
    const request = (view: string, extra: Record<string, string> = {}) =>
      new Request(`${ORIGIN}/api/v1/artifacts/${slug}?view=${view}&version=${versionId}`, {
        headers: { cookie: "reslope_anon=reader-cookie-secret", "user-agent": "Mozilla/5.0 fixture reader", ...extra },
      });
    for (const check of [
      request("metadata"), request("reader", { "user-agent": "Googlebot/2.1" }),
      request("reader", { "sec-purpose": "prefetch" }), request("reader", { dnt: "1" }),
      request("reader", { "sec-gpc": "1" }),
    ]) {
      expect((await readSiteGET(check, params)).status).toBe(200);
    }
    await flushAfterResponseForTests();
    expect(rec.named("artifact_viewed")).toHaveLength(0);

    for (let read = 0; read < 2; read++) {
      expect((await readSiteGET(request("reader"), params)).status).toBe(200);
    }
    await flushAfterResponseForTests();
    await vi.waitFor(() => expect(rec.named("artifact_viewed")).toHaveLength(2));
    for (const event of rec.named("artifact_viewed")) {
      expect(event.distinctId).toMatch(/^anon_[0-9a-f]{32}$/);
      expect(event.properties).toMatchObject({ slug, entry: "direct", version_id: versionId, auth: "anonymous", source: "web", client: "browser" });
    }
    expect(JSON.stringify(rec.events)).not.toMatch(/reader-cookie-secret|RAW-READER-CONTENT/);
  });

  it("count anonymous and share-link readers without their cookie, and skip bots and Do Not Track", async () => {
    process.env.RESLOPE_POSTHOG_KEY = KEY;
    const rec = recorder();
    __setAnalyticsSinkForTests(rec.sink);
    await insertSite({ id: SITE, slug: "ph-view", title: "Viewed", kind: "single", editToken: "tok", visibility: "public" });
    const site = (await getSite(SITE))!;

    await logSiteOpen(reader(), site, null, "anon-cookie-secret");
    await logSiteOpen(reader(), site, { userId: "u_reader" } as Session, null);
    const share = await createShare({
      id: "shr_1", siteId: SITE, tokenHash: "th-ph-1", policy: "public",
      passcodeHash: null, label: null, createdBy: null, createdAnonId: null, expiresAt: null,
    });
    await logShareView(reader({ "x-real-ip": "203.0.113.8" }), share, null, null, site);
    await logSiteOpen(reader({ "user-agent": "Slackbot-LinkExpanding 1.0" }), site, null, "anon-bot");
    await logSiteOpen(reader({ dnt: "1" }), site, null, "anon-dnt");
    await vi.waitFor(() => expect(rec.named("artifact_viewed")).toHaveLength(3));

    const views = rec.named("artifact_viewed");
    const anon = views.find((e) => e.properties.entry === "direct" && !e.properties.signed_in)!;
    const member = views.find((e) => e.properties.signed_in)!;
    const viaLink = views.find((e) => e.properties.entry === "share_link")!;
    expect(anon.distinctId).toMatch(/^anon_[0-9a-f]{32}$/);
    expect(anon.properties).toMatchObject({ slug: "ph-view", site_id: SITE, entry: "direct", signed_in: false, $process_person_profile: false });
    expect(member).toMatchObject({ distinctId: "u_reader", properties: { entry: "direct", signed_in: true } });
    expect(viaLink.properties).toMatchObject({ entry: "share_link", share_id: "shr_1", slug: "ph-view" });
    expect(JSON.stringify(rec.events)).not.toContain("anon-cookie-secret");
  });
});

describe("MCP and REST shape", () => {
  it("records the tool name, never its arguments", async () => {
    process.env.RESLOPE_POSTHOG_KEY = KEY;
    const rec = recorder();
    __setAnalyticsSinkForTests(rec.sink);
    const mcp = new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { authorization: "Bearer aho_x" } });
    captureMcpMessage(mcp, "u1", { jsonrpc: "2.0", method: "initialize", params: { clientInfo: { name: "claude-code", version: "2.1" } } });
    captureMcpMessage(mcp, "u1", { jsonrpc: "2.0", method: "tools/call", params: { name: "reslope_publish", arguments: { html: "SECRET-CONTENT" } } });
    await vi.waitFor(() => expect(rec.events).toHaveLength(2));
    expect(rec.named("mcp_session_started")[0].properties).toMatchObject({ source: "mcp", mcp_client: "claude-code" });
    expect(rec.named("mcp_tool_called")[0].properties).toMatchObject({ source: "mcp", tool: "reslope_publish" });
    expect(JSON.stringify(rec.events)).not.toContain("SECRET-CONTENT");
  });

  it("masks ids and tokens in API routes but keeps the artifact slug", () => {
    expect(normalizeApiRoute("/api/v1/artifacts/my-report/comments/cth_123/messages")).toEqual({ route: "/api/v1/artifacts/:slug/comments/:id/messages", slug: "my-report" });
    expect(normalizeApiRoute("/api/v1/shares/s3cr3t-token")).toEqual({ route: "/api/v1/shares/:id", slug: null });
    expect(normalizeApiRoute("/api/v1/uploads/ver_1/files/a/b.html")).toEqual({ route: "/api/v1/uploads/:id/files/:path", slug: null });
  });

  it("leaves the key of a preview address out", () => {
    for (const mark of ["~", "%7E"]) {
      expect(normalizeApiRoute(`/api/preview/my-report${mark}v3.s3cr3t/index.html`)).toMatchObject({ slug: "my-report" });
    }
  });
});

describe("browser URL scrubbing", () => {
  it("drops queries and masks share and collection tokens", () => {
    expect(scrubUrl(`${ORIGIN}/v/tok_secret?e=1#x`, ORIGIN)).toBe(`${ORIGIN}/v/:token`);
    expect(scrubUrl(`${ORIGIN}/c/col_secret/more`, ORIGIN)).toBe(`${ORIGIN}/c/:token/more`);
    expect(scrubUrl(`${ORIGIN}/s/report?version=v2`, ORIGIN)).toBe(`${ORIGIN}/s/report`);
    expect(scrubUrl("https://mail.example/inbox/123?q=x", ORIGIN)).toBe("https://mail.example/");
    const event = scrubEvent({
      properties: { $current_url: `${ORIGIN}/oauth/authorize?state=abc`, $pathname: "/v/tok_secret", $referrer: "$direct", utm_source: "x" },
      $set_once: { $initial_current_url: `${ORIGIN}/activate?code=ABCD-EFGH` },
    }, ORIGIN)!;
    expect(event.properties).toEqual({ $current_url: `${ORIGIN}/oauth/authorize`, $pathname: "/v/:token", $referrer: "$direct" });
    expect(event.$set_once).toEqual({ $initial_current_url: `${ORIGIN}/activate` });
  });

  it("scrubs SDK session entry and search attribution at a mounted share", () => {
    const event = scrubMountedEvent({ properties: {
      $session_entry_url: `${ORIGIN}/mount/v/private-link?search=internal#anchor`,
      $session_entry_pathname: "/mount/v/private-link",
      $session_entry_referrer: "https://mail.example/inbox?preview=private-link",
      $session_entry_utm_source: "internal",
      ph_keyword: "internal",
    } }, ORIGIN, "/mount")!;
    expect(event.properties).toEqual({
      $session_entry_url: `${ORIGIN}/mount/v/:token`,
      $session_entry_pathname: "/mount/v/:token",
      $session_entry_referrer: "https://mail.example/",
    });
  });
});
