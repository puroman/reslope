import { __resetStorageForTests } from "@/lib/storage";
import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { POST as mcp, GET as mcpGet } from "@/lib/mcp/transport";
import { POST as mint } from "@/lib/application/identity/tokens";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSiteBySlug } from "@/lib/db-sites";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { mintSession } from "@/lib/session";
import { canReadSite } from "@/lib/share";
import { accessOf, teamAudience } from "@/lib/sharing-access";
import { runNextPackageJob } from "@/lib/package-jobs";

const origin = "http://test.local";
const env = ["RESLOPE_DATA_DIR", "RESLOPE_OIDC_ISSUER", "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_CREATE_POLICY", "RESLOPE_DEFAULT_VISIBILITY", "RESLOPE_ALLOWED_EMAIL_DOMAINS"];
let dir: string;
const clients: Client[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcp-team-")); process.env.RESLOPE_DATA_DIR = dir;
  process.env.RESLOPE_OIDC_ISSUER = "https://identity.test"; process.env.RESLOPE_OIDC_CLIENT_ID = "test"; process.env.RESLOPE_OIDC_CLIENT_SECRET = "test";
  process.env.RESLOPE_CREATE_POLICY = "open"; process.env.RESLOPE_DEFAULT_VISIBILITY = "private";
  process.env.RESLOPE_ALLOWED_EMAIL_DOMAINS = "example.test";
});
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await closeDbForTests();
  __resetStorageForTests();
  rmSync(dir, { recursive: true, force: true });
  for (const k of env) delete process.env[k];
  __resetRateLimitForTests();
});
async function identity(subject: string) {
  const user = await upsertUser({ authProvider: "test", providerSubject: subject, email: `${subject}@example.test`, emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  const headers = { cookie: cookie.split(";")[0], origin, "content-type": "application/json" };
  const response = await mint(new Request(`${origin}/api/v1/me/tokens`, { method: "POST", headers, body: JSON.stringify({ name: subject }) }));
  return { ...await response.json(), cookie: headers.cookie } as { token: string; cookie: string };
}
async function connect(token: string) {
  const c = new Client({ name: "team", version: "1" }); clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: async (input, init) => {
    const request = new Request(input, init); return request.method === "POST" ? mcp(request) : mcpGet();
  } }));
  return c;
}
async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await c.callTool({ name: `reslope_${name}`, arguments: args });
  const content = result.content as { text: string }[];
  return { error: Boolean(result.isError), data: JSON.parse(content[0].text) };
}
const readAs = async (slug: string, cookie?: string) => {
  const site = (await getSiteBySlug(slug))!;
  return canReadSite(new Request(`${origin}/s/${slug}`, { headers: cookie ? { cookie } : {} }), site, undefined, false);
};

it("publishes with team access in one call: colleagues read, anonymous visitors do not, no share is created", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token);
  const published = await call(ca, "publish", { html: "<html><body>Team report</body></html>", title: "Team report", visibility: "team" });
  expect(published.error).toBe(false);
  expect(published.data).toMatchObject({ visibility: "team", access: "team", mainAudience: "login", audienceLabel: "People signed in with @example.test" });
  const slug = published.data.slug as string;
  expect(await readAs(slug, bob.cookie)).toBe(true);
  expect(await readAs(slug)).toBe(false);
  const shares = await call(ca, "get_artifact", { slug, include: ["shares"] });
  expect(shares.data.shares ?? []).toHaveLength(0);
  expect((await call(ca, "get_visibility", { slug })).data).toMatchObject({ access: "team", mainAudience: "login" });
});

it("switches an existing artifact between team, private and unlisted without a new version", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token);
  const { data: site } = await call(ca, "publish", { html: "<html><body>Draft</body></html>", title: "Draft" });
  expect(await readAs(site.slug, bob.cookie)).toBe(false);
  const before = (await call(ca, "export", { slug: site.slug })).data.versionId;
  expect(before).toEqual(expect.any(String));
  expect((await call(ca, "update", { slug: site.slug, visibility: "team" })).data).toMatchObject({ access: "team" });
  expect(await readAs(site.slug, bob.cookie)).toBe(true);
  expect((await call(ca, "export", { slug: site.slug })).data.versionId).toBe(before);
  expect((await call(ca, "set_visibility", { slug: site.slug, visibility: "private" })).data).toMatchObject({ access: "private", mainAudience: "private" });
  expect(await readAs(site.slug, bob.cookie)).toBe(false);
  expect((await call(ca, "set_visibility", { slug: site.slug, visibility: "unlisted" })).data).toMatchObject({ access: "unlisted", mainAudience: "anyone" });
  expect(await readAs(site.slug)).toBe(true);
});

it("refuses team access to someone who cannot manage sharing", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token), cb = await connect(bob.token);
  const { data: site } = await call(ca, "publish", { html: "<html><body>Mine</body></html>", title: "Mine" });
  expect((await call(cb, "set_visibility", { slug: site.slug, visibility: "team" })).error).toBe(true);
  expect(await readAs(site.slug, bob.cookie)).toBe(false);
});

it("maps team to the organization when the artifact has one, otherwise to signed-in users", () => {
  expect(teamAudience("tenant_abc")).toBe("tenant");
  expect(teamAudience("init")).toBe("login");
  expect(accessOf("tenant", "tenant_abc")).toBe("team");
  expect(accessOf("login", "init")).toBe("team");
  expect(accessOf("login", "tenant_abc")).toBe("signed_in");
  expect(accessOf("anyone", "init")).toBe("unlisted");
});

it("applies a requested visibility to a package once the worker finishes it", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token);
  const queued = await call(ca, "publish", { files: [{ path: "index.html", content: "<html><body>Package</body></html>" }, { path: "notes.txt", content: "n" }], title: "Package", visibility: "team" });
  expect(queued.error).toBe(false);
  expect(queued.data.status).toBe("queued");
  expect(queued.data.visibilityNextStep).toMatch(/applied when processing completes/);
  await runNextPackageJob();
  const done = (await call(ca, "upload_status", { upload_id: queued.data.versionId })).data;
  expect(done.status).toBe("completed");
  const slug = done.result.slug as string;
  expect((await call(ca, "get_visibility", { slug })).data).toMatchObject({ access: "team" });
  expect(await readAs(slug, bob.cookie)).toBe(true);
});

it("fails a visibility-only update that changes nothing", async () => {
  const alice = await identity("alice"), bob = await identity("bob");
  const ca = await connect(alice.token), cb = await connect(bob.token);
  const { data: site } = await call(ca, "publish", { html: "<html><body>Mine</body></html>", title: "Mine" });
  const denied = await call(cb, "update", { slug: site.slug, visibility: "team" });
  expect(denied.error).toBe(true);
  expect(denied.data.visibilityError).toBeUndefined();
  expect((await call(ca, "update", { slug: site.slug, visibility: "team" })).data).toMatchObject({ slug: site.slug, access: "team" });
});

it("returns the recorded access without undoing a later private setting on keyed replay", async () => {
  const alice = await identity("alice");
  const ca = await connect(alice.token);
  const args = { html: "<html><body>Keyed</body></html>", title: "Keyed", visibility: "team", operation_key: "team-replay-0001" };
  const first = await call(ca, "publish", args);
  expect(first.data).toMatchObject({ access: "team" });
  await call(ca, "set_visibility", { slug: first.data.slug, visibility: "private" });
  const replay = await call(ca, "publish", args);
  expect(replay.data).toMatchObject({ slug: first.data.slug, access: "team" });
  expect((await call(ca, "get_visibility", { slug: first.data.slug })).data).toMatchObject({ access: "private" });
});
