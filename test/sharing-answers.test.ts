import { afterEach, expect, it, vi } from "vitest";
import { GET as identity } from "@/lib/application/identity";
import { GET as official, PUT as designate } from "@/lib/application/official";
import { POST as assign } from "@/lib/application/account/admin-site-owner";
import { effectiveAuthorization } from "@/lib/authorization";
import { sha256hex } from "@/lib/crypto";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { mintSession } from "@/lib/session";
import { hashToken, requestShareAccess } from "@/lib/share";
import { createSite } from "@/lib/sites";

const origin = "https://sharing.example";
const route = (slug: string) => ({ params: Promise.resolve({ slug }) });
afterEach(async () => { vi.unstubAllEnvs(); await closeDbForTests(); });

async function account() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("sub"),
    email: createId("mail") + "@example.org", emailVerified: true, displayName: "Site owner" });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, cookie: cookie.split(";")[0] };
}

it("varies identity by credential and returns a feed digest only to the signed-in feed", async () => {
  const { user, cookie } = await account();
  for (const signedIn of [false, true]) for (const feed of [false, true]) {
    const response = await identity(new Request(origin + (feed ? "/?controls=feed" : "/"), { headers: { cookie: signedIn ? cookie : "" } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("vary")).toBe("Cookie, Authorization");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
    const body = await response.json();
    expect(body.user?.id ?? null).toBe(signedIn ? user.id : null);
    expect(body.identityDigest).toBe(feed && signedIn ? sha256hex(user.id) : undefined);
    expect("autoLogin" in body).toBe(!signedIn);
    expect("isAdmin" in body).toBe(signedIn);
    expect(body.uploadLimits).toMatchObject({ archiveChunkBytes: 4194304, maxFiles: expect.any(Number) });
  }
});

it("keeps official details and effective grants scoped to the visitor even with a second token in the URL", async () => {
  const { user, cookie } = await account();
  const { site, version } = await createSite({ mode: "paste", html: "first" }, { ownerId: user.id });
  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  const token = createId("link");
  await createShare({ id: createId("share"), siteId: site.id, tokenHash: hashToken(token), versionId: version.id,
    policy: "public", mode: "view", passcodeHash: null, label: null, createdBy: user.id, createdAnonId: null, expiresAt: null });
  const context = route(site.slug);
  const put = await designate(new Request(origin, { method: "PUT", headers: { origin, cookie }, body: JSON.stringify({ versionId: version.id }) }), context);
  expect(put.status).toBe(200);
  for (const [headers, status, manage] of [
    [{ cookie }, 200, true], [{}, 200, false], [{ "x-artifact-share": "missing" }, 404, false],
  ] as const) {
    const request = new Request(origin + "/?share=" + token, { headers });
    const response = await official(request, context);
    expect(response.status).toBe(status);
    const resource = { type: "site" as const, id: site.id };
    if (status === 404) {
      expect(await response.json()).toEqual({ error: "site not found" });
      expect(await requestShareAccess(request, site)).toBeNull();
      await expect(effectiveAuthorization(request, resource)).rejects.toMatchObject({ statusCode: 404 });
      continue;
    }
    const answer = await response.json();
    expect(answer).toMatchObject({ canManage: manage, officialVersionId: version.id, currentVersionId: version.id });
    expect(answer.officialSetByName).toBe(manage ? user.displayName : undefined);
    expect("officialRevision" in answer).toBe(manage);
    expect(await effectiveAuthorization(request, resource)).toMatchObject({ permissions: { canManageGrants: manage }, sources: [] });
  }
});

it("checks the operator, destination membership and previous owner before assigning an anonymous site", async () => {
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "operator");
  const { site } = await createSite({ mode: "paste", html: "anonymous" });
  const { user } = await account();
  const post = (email: string, authorization = "Bearer operator", slug = site.slug) => assign(new Request(origin, {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify({ email }),
  }), route(slug));
  expect((await post(user.email!, "")).status).toBe(401);
  const missingSite = await post(user.email!, undefined, createId("absent"));
  expect(missingSite.status).toBe(404);
  expect(await missingSite.json()).toEqual({ error: "site not found" });
  const missingUser = await post("unknown@example.org");
  expect(missingUser.status).toBe(404);
  expect(await missingUser.json()).toEqual({ error: "An active account with this verified email must sign in first", code: "user_not_found" });
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [user.id]);
  expect((await post(user.email!)).status).toBe(403);
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES('init',$1)", [user.id]);
  expect(await (await post(user.email!)).json()).toEqual({ ok: true, ownerId: user.id });
  const conflict = await post(user.email!);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ error: "This site already has an owner", code: "already_owned" });
});
