import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as authz from "@/lib/authz";
import { DELETE, GET } from "@/lib/application/site";
import { POST } from "@/lib/application/site-collection";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { getSiteBySlug } from "@/lib/db-sites";
import { mintSession } from "@/lib/session";
import { createSite } from "@/lib/sites";
import { updateSiteVisibility } from "./fixtures/stored";

beforeEach(() => {
  vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example/oidc");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_ID", "web");
  vi.stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "example");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

const origin = "https://x";
const endpoint = origin + "/api/v1/artifacts";
const headers = { origin, "x-forwarded-proto": "https" };
const route = (slug: string) => ({ params: Promise.resolve({ slug }) });
const read = (slug: string, requestHeaders: Record<string, string> = { "x-forwarded-proto": "https" }) =>
  GET(new Request(endpoint + "/" + slug, { headers: requestHeaders }), route(slug));

async function postMap() {
  const result = await POST(new Request(endpoint, {
    method: "POST", headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ mode: "paste", html: "<title>victim</title><body>hi</body>" }),
  }));
  expect(result.status).toBe(200);
  const { slug } = await result.json();
  const stored = () => getSiteBySlug(slug);
  const site = (await stored())!;
  expect(site.ownerId).toBeNull();
  expect(site.anonOwnerId).toMatch(/^anon_/);
  const remove = (id: string) => DELETE(new Request(endpoint + "/" + slug, {
    method: "DELETE", headers: { ...headers, cookie: "__Host-reslope_anon=" + encodeURIComponent(id) },
  }), route(slug));
  return { site, stored, remove };
}

it.each(["public", "edit token"])("keeps creator credentials out of the %s site response", async mode => {
  const { site } = await postMap();
  const response = await read(site.slug, mode === "public" ? undefined : { "x-edit-token": site.editToken });
  expect(response.status).toBe(200);
  const raw = await response.text();
  expect(raw).not.toContain(site.anonOwnerId!);
  const body = JSON.parse(raw);
  if (mode === "public") expect(body).not.toHaveProperty("content");
  expect(body.site).toMatchObject({ slug: site.slug, currentVersionId: site.currentVersionId });
  for (const key of ["anonOwnerId", "editToken", "claimToken"]) expect(body.site).not.toHaveProperty(key);
  expect(JSON.stringify(body)).not.toMatch(/"anon_/);
});

it("denies deletion with a cookie assembled from the public JSON", async () => {
  const { site, stored, remove } = await postMap();
  const data = await (await read(site.slug)).json();
  const candidate = JSON.stringify(data).match(/"(anon_[^"]+)"/)?.[1] ?? data.site.anonOwnerId ?? "anon_nothing_left_to_steal";
  expect((await remove(candidate)).status).toBe(403);
  expect((await stored())!.deletedAt).toBeNull();
});

it("accepts the original browser's deletion request", async () => {
  const { site, stored, remove } = await postMap();
  expect((await remove(site.anonOwnerId!)).status).toBe(200);
  expect((await stored())!.deletedAt).not.toBeNull();
});

it("removes account ownership from an unlisted response on mid-read revocation", async () => {
  const account = await upsertUser({ authProvider: "test", providerSubject: "cartographer", email: "artist@example.org", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), account.id);
  const { site } = await createSite({ mode: "paste", html: "<p>Owned" }, { ownerId: account.id });
  await updateSiteVisibility(site.id, "unlisted");
  const details = async () => (await (await read(site.slug, { cookie: cookie.split(";")[0] })).json()).site;
  expect((await details()).ownerId).toBe(account.id);
  const decide = authz.describePermissions;
  vi.spyOn(authz, "describePermissions").mockImplementationOnce(async (...args) => {
    await rbacQuery("DELETE FROM sessions WHERE user_id=$1", [account.id]);
    return decide(...args);
  });
  const publicView = await details();
  expect(publicView.slug).toBe(site.slug);
  expect(publicView).not.toHaveProperty("ownerId");
});
