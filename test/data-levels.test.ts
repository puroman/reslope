import { afterEach, expect, it, vi } from "vitest";
import { inviteGuest, revokeShare, updateSiteVisibility } from "./fixtures/stored";
import { apiAuditContext } from "@/lib/audit";
import { POST as unlockMainPasscode } from "@/lib/application/main-passcode-unlock";
import { resolveDataAdmission, type DataLevel } from "@/lib/data/levels";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { insertOauthTokens, insertPublishToken, revokePublishToken, setUserDisabled, upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { managedMainPasscode } from "@/lib/main-passcode";
import { SCOPE_READ } from "@/lib/delegation/scopes";
import { authorizePreview } from "@/lib/preview-access";
import { previewSecret, rotatePreviewSecret } from "@/lib/preview-secret";
import { publicationPolicy } from "@/lib/publication-policy";
import { createPublishTokenSecret, hashTokenSecret, OAUTH_ACCESS_TOKEN_PREFIX } from "@/lib/publish-token";
import { putTenantAdmin } from "@/lib/role-bindings";
import { putUserSiteRole } from "./site-role";
import { mintSession } from "@/lib/session";
import { buildPasscodeCookie, hashPasscode, hashToken } from "@/lib/share";
import { siteSharingChange } from "@/lib/application/main-sharing";
import { createSite, editSite } from "@/lib/sites";
import type { SharePolicy, Site, Visibility } from "@/lib/types";
import type { ShareMode } from "@/lib/rbac";
import { isolatePostgres } from "./fixtures/isolated-postgres";

const origin = "https://data-levels.test";
async function resolveDataAccess(...args: Parameters<typeof resolveDataAdmission>) {
  return (await resolveDataAdmission(...args))?.access ?? noAccess;
}
const noAccess = { level: "none", viewerId: null } as const;
const anonymousRead = { level: "view", viewerId: null };

isolatePostgres();

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

function request(cookie = "", headers: Record<string, string> = {}, path = "/") {
  return new Request(origin + path, { headers: { origin, cookie, ...headers } });
}

async function account(domain = "team.test") {
  const user = await upsertUser({
    authProvider: "data-levels",
    providerSubject: createId("identity"),
    email: `${createId("email")}@${domain}`,
    emailVerified: true,
  });
  const login = await mintSession(request(), user.id);
  return { user, cookie: login.cookie.split(";")[0] };
}
type Account = Awaited<ReturnType<typeof account>>;

async function artifact(owner: Account, visibility: Visibility = "private", tenantId = owner.user.tenantId) {
  const { site } = await createSite(
    { mode: "paste", html: "<h1>Data levels</h1>" },
    { ownerId: owner.user.id, tenantId: tenantId ?? undefined },
  );
  if (site.visibility !== visibility) await updateSiteVisibility(site.id, visibility);
  return { ...site, visibility };
}

async function link(site: Site, mode: ShareMode, {
  policy = "public", versionId = null, expiresAt = null, passcodeHash = null,
}: { policy?: SharePolicy; versionId?: string | null; expiresAt?: number | null; passcodeHash?: string | null } = {}) {
  const token = createId("token");
  const share = await createShare({
    id: createId("link"), siteId: site.id, tokenHash: hashToken(token),
    policy, mode, versionId, expiresAt, passcodeHash,
    label: null, createdBy: site.ownerId, createdAnonId: null,
  });
  return {
    share: { ...share, tokenHash: hashToken(token), passcodeHash },
    request: (cookie = "", extra = "") => request([cookie, extra].filter(Boolean).join("; "), { "x-artifact-share": token }),
    queryRequest: () => request("", {}, "/?share=" + token),
  };
}

async function expectSignedIn(result: Promise<{ level: DataLevel; viewerId: string | null }>, level: DataLevel) {
  const access = await result;
  expect(access.level).toBe(level);
  expect(access.viewerId).toMatch(/^u_[A-Za-z0-9_-]{22}$/);
  return access.viewerId;
}

it("maps actual site roles, tenant membership, and explicit workspace management", async () => {
  const owner = await account(), editor = await account(), siteAdmin = await account(),
    viewer = await account(), commenter = await account(), member = await account(), workspaceAdmin = await account();
  const site = await artifact(owner);
  const publicSite = await artifact(owner, "public");
  for (const [user, role] of [[editor.user, "editor"], [siteAdmin.user, "admin"], [viewer.user, "viewer"], [commenter.user, "commenter"]] as const) {
    await putUserSiteRole(rbacQuery, site.id, user.id, role, null);
    await putUserSiteRole(rbacQuery, publicSite.id, user.id, role, null);
  }
  await putTenantAdmin(rbacQuery, site.tenantId, workspaceAdmin.user.id, true, null);

  for (const [who, level] of [[owner, "owner"], [editor, "admin"], [siteAdmin, "admin"], [viewer, "view"], [commenter, "view"]] as const) {
    await expectSignedIn(resolveDataAccess(request(who.cookie), site.id), level);
    await expectSignedIn(resolveDataAccess(request(who.cookie), publicSite.id), level);
  }
  expect(await resolveDataAccess(request(member.cookie), site.id)).toEqual(noAccess);
  await expectSignedIn(resolveDataAccess(request(member.cookie), publicSite.id), "interact");
  await siteSharingChange(request(owner.cookie), site.id, { action: "custom", policy: { audience: "login", comments: false } });
  await expectSignedIn(resolveDataAccess(request(member.cookie), site.id), "interact");
  await siteSharingChange(request(owner.cookie), site.id, { action: "custom", policy: { audience: "private", comments: false } });
  expect(await resolveDataAccess(request(workspaceAdmin.cookie), site.id)).toEqual(noAccess);
  await expectSignedIn(resolveDataAccess(request(workspaceAdmin.cookie), publicSite.id), "interact");
  await expectSignedIn(resolveDataAccess(request(workspaceAdmin.cookie, { "x-management-reason": "Review data access" }), site.id), "admin");
  await expectSignedIn(resolveDataAccess(request(owner.cookie, { "x-management-reason": "Review my site" }), site.id), "owner");
});

it("bounds signed-in share visits by link mode and keeps outsiders read-only", async () => {
  const owner = await account(), member = await account(), outsider = await account();
  const site = await artifact(owner);
  await rbacQuery("DELETE FROM tenant_members WHERE tenant_id=$1 AND user_id=$2", [site.tenantId, outsider.user.id]);
  for (const mode of ["view", "comment", "edit"] as const) {
    const access = await link(site, mode);
    await expectSignedIn(resolveDataAccess(access.request(member.cookie), site.id), mode === "edit" ? "interact" : "view");
    await expectSignedIn(resolveDataAccess(access.request(owner.cookie), site.id), mode === "edit" ? "owner" : "view");
    await expectSignedIn(resolveDataAccess(access.request(outsider.cookie), site.id), "view");
    expect(await resolveDataAccess(access.queryRequest(), site.id)).toEqual(anonymousRead);
  }
  const editLink = await link(site, "edit");
  await putUserSiteRole(rbacQuery, site.id, member.user.id, "commenter", null);
  await expectSignedIn(resolveDataAccess(editLink.request(member.cookie), site.id), "view");
  await rbacQuery(
    "INSERT INTO role_bindings(id,subject_type,resource_type,resource_site_id,role_id,created_at,updated_at) VALUES($1,'everyone','site',$2,'editor',1,1)",
    [createId("binding"), site.id],
  );
  await expectSignedIn(resolveDataAccess(request(outsider.cookie), site.id), "view");
  expect(await resolveDataAccess(request(), site.id)).toEqual(anonymousRead);
});

it("keeps signed-in guests read-only, including on owned sites, and enforces share admission", async () => {
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "team.test");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const owner = await account(), guest = await account("outside.test");
  const site = await artifact(owner);
  const named = await link(site, "edit", { policy: "people" });
  expect(await resolveDataAccess(named.request(guest.cookie), site.id)).toEqual(noAccess);
  await inviteGuest(named.share.id, { email: guest.user.email }, owner.user.id);
  await expectSignedIn(resolveDataAccess(named.request(guest.cookie), site.id), "view");
  expect(await resolveDataAccess(named.request(), site.id)).toEqual(noAccess);
  const loginLink = await link(site, "edit", { policy: "login" });
  expect(await resolveDataAccess(loginLink.request(guest.cookie), site.id)).toEqual(noAccess);
  await expectSignedIn(resolveDataAccess(request(guest.cookie), (await artifact(guest)).id), "view");
});

it("allows anonymous public, unlisted and unlocked passcode readers without identifiers", async () => {
  const owner = await account(), member = await account();
  const site = await artifact(owner);
  expect(await resolveDataAccess(request(), site.id)).toEqual(noAccess);
  expect(await resolveDataAccess(request(), (await artifact(owner, "public")).id)).toEqual(anonymousRead);
  expect(await resolveDataAccess(request(), (await artifact(owner, "unlisted")).id)).toEqual(anonymousRead);

  const protectedShare = await link(site, "edit", { policy: "passcode", passcodeHash: hashPasscode("SAFE123") });
  expect(await resolveDataAccess(protectedShare.request(), site.id)).toEqual(noAccess);
  const shareCookie = (await buildPasscodeCookie(request(), protectedShare.share)).split(";")[0];
  expect(await resolveDataAccess(protectedShare.request("", shareCookie), site.id)).toEqual(anonymousRead);

  await siteSharingChange(request(owner.cookie), site.id, { action: "custom", policy: { audience: "passcode", comments: true } });
  const unlocked = await unlockMainPasscode(new Request(origin, {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ passcode: await managedMainPasscode(site.id) }),
  }), { params: Promise.resolve({ slug: site.slug }) });
  expect(unlocked.status).toBe(200);
  const mainCookie = unlocked.headers.get("set-cookie")!.split(";")[0];
  expect(await resolveDataAccess(request(), site.id)).toEqual(noAccess);
  expect(await resolveDataAccess(request(mainCookie), site.id)).toEqual(anonymousRead);
  await expectSignedIn(resolveDataAccess(request(`${member.cookie}; ${mainCookie}`), site.id), "view");
  await siteSharingChange(request(owner.cookie), site.id, { action: "reset-passcode" });
  expect(await resolveDataAccess(request(mainCookie), site.id)).toEqual(noAccess);
});

it("evaluates pinned and live links within their site and version bounds", async () => {
  const owner = await account();
  const site = await artifact(owner);
  const pinned = await link(site, "comment", { versionId: site.currentVersionId });
  const ctx = apiAuditContext(request(owner.cookie), { kind: "user", userId: owner.user.id, anonId: null });
  const edited = await editSite(site.slug, { content: "<h1>Next snapshot</h1>" }, ctx);
  if (!edited || !("version" in edited)) throw new Error("Fixture edit failed");
  const latest = await link(site, "view");
  expect(await resolveDataAccess(pinned.request(), site.id)).toEqual(anonymousRead);
  expect(await resolveDataAccess(pinned.request(), site.id, { versionId: edited.version.id })).toEqual(noAccess);
  expect(await resolveDataAccess(latest.request(), site.id, { versionId: site.currentVersionId })).toEqual(noAccess);
  expect(await resolveDataAccess(pinned.request(), (await artifact(owner, "public")).id)).toEqual(noAccess);
  const foreign = await artifact(owner, "public");
  expect(await resolveDataAccess(request(owner.cookie), site.id, { versionId: foreign.currentVersionId })).toEqual(noAccess);
  expect(await resolveDataAccess(request(owner.cookie), site.id, { versionId: "unknown" })).toEqual(noAccess);

  const key = (await authorizePreview(pinned.request(), (await getSite(site.id))!, null))?.key;
  expect(key).toBeTruthy();
  expect(await resolveDataAccess(request("", { "x-reslope-preview-key": key! }), site.id)).toEqual(noAccess);
  await revokeShare(pinned.share.id);
  expect(await resolveDataAccess(pinned.request(owner.cookie), site.id)).toEqual(noAccess);
  const expired = await link(site, "edit", { expiresAt: Date.now() - 1000 });
  expect(await resolveDataAccess(expired.request(), site.id)).toEqual(noAccess);

  vi.spyOn(publicationPolicy, "allowsRequestVersion").mockResolvedValue(false);
  expect(await resolveDataAccess(latest.request(), site.id)).toEqual(noAccess);
  expect(await resolveDataAccess(request(owner.cookie), site.id)).toEqual(noAccess);
});

it("rechecks account status, tenant status, current grants, and site state", async () => {
  const owner = await account(), member = await account();
  const site = await artifact(owner);
  await putUserSiteRole(rbacQuery, site.id, member.user.id, "editor", null);
  await expectSignedIn(resolveDataAccess(request(member.cookie), site.id), "admin");
  await putUserSiteRole(rbacQuery, site.id, member.user.id, null, null);
  expect(await resolveDataAccess(request(member.cookie), site.id)).toEqual(noAccess);
  await setUserDisabled(member.user.id, Date.now(), "Data access test");
  expect(await resolveDataAccess(request(member.cookie), (await artifact(owner, "public")).id)).toEqual(noAccess);
  await rbacQuery("UPDATE sites SET taken_down_at=$1 WHERE id=$2", [Date.now(), site.id]);
  await expectSignedIn(resolveDataAccess(request(owner.cookie), site.id), "view");
  await rbacQuery("UPDATE tenants SET disabled_at=$1 WHERE id=$2", [Date.now(), site.tenantId]);
  expect(await resolveDataAccess(request(owner.cookie), site.id)).toEqual(noAccess);
  await rbacQuery("UPDATE tenants SET disabled_at=NULL WHERE id=$1", [site.tenantId]);
  await rbacQuery("UPDATE sites SET deleted_at=$1 WHERE id=$2", [Date.now(), site.id]);
  expect(await resolveDataAccess(request(owner.cookie), site.id)).toEqual(noAccess);
  expect(await resolveDataAccess(request(owner.cookie), "unknown")).toEqual(noAccess);
});

it("requires a user and explicit management authority to administer data", async () => {
  const owner = await account(), platform = await account(), workspace = await account();
  const site = await artifact(owner);
  const reason = { "x-management-reason": "Review data access" };
  vi.stubEnv("RESLOPE_ADMIN_EMAILS", platform.user.email!);
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "fixture-operator-secret");

  await expectSignedIn(resolveDataAccess(request(platform.cookie), site.id), "view");
  await expectSignedIn(resolveDataAccess(request(platform.cookie, reason), site.id), "admin");
  expect(await resolveDataAccess(request("", { authorization: "Bearer fixture-operator-secret", ...reason }), site.id))
    .toEqual(anonymousRead);

  await putTenantAdmin(rbacQuery, site.tenantId, workspace.user.id, true, null);
  const token = createPublishTokenSecret();
  await insertPublishToken({ id: hashTokenSecret(token), userId: workspace.user.id, name: "Agent", createdAt: Date.now() });
  expect(await resolveDataAccess(request("", { authorization: "Bearer " + token, ...reason }), site.id)).toEqual(noAccess);
});

it("bounds personal and read-only OAuth tokens by the user's authority and token scope", async () => {
  const owner = await account();
  const site = await artifact(owner);
  const token = createPublishTokenSecret(), tokenId = hashTokenSecret(token);
  await insertPublishToken({ id: tokenId, userId: owner.user.id, name: "Agent", createdAt: Date.now() });
  const agent = request("", { authorization: "Bearer " + token });
  const viewerId = await expectSignedIn(resolveDataAccess(request(owner.cookie), site.id), "owner");
  expect(await resolveDataAccess(agent, site.id)).toEqual({ level: "owner", viewerId });
  await revokePublishToken(tokenId, owner.user.id);
  expect(await resolveDataAccess(agent, (await artifact(owner, "public")).id)).toEqual(noAccess);

  const secret = OAUTH_ACCESS_TOKEN_PREFIX + createId("oauth"), now = Date.now();
  await insertOauthTokens([{
    id: hashTokenSecret(secret), kind: "access", grantId: createId("grant"), userId: owner.user.id,
    clientId: "https://client.test", clientName: "Reader", scope: SCOPE_READ, resource: origin + "/mcp",
    grantCreatedAt: now, createdAt: now, expiresAt: now + 60_000, absoluteExpiresAt: now + 60_000,
    lastUsedAt: null, revokedAt: null,
  }]);
  expect(await resolveDataAccess(request("", { authorization: "Bearer " + secret }, "/mcp"), site.id))
    .toEqual({ level: "view", viewerId });
  expect(await resolveDataAccess(request(), (await artifact(owner, "public")).id)).toEqual(anonymousRead);
});

it("enforces the permission catalog and keeps viewer IDs opaque and stable across site and preview changes", async () => {
  const owner = await account(), other = await account();
  const site = await artifact(owner);
  const viewerId = await expectSignedIn(resolveDataAccess(request(owner.cookie), site.id), "owner");
  expect(viewerId).not.toContain(owner.user.id);
  expect(viewerId).not.toContain(owner.user.email!);
  expect(await expectSignedIn(resolveDataAccess(request(owner.cookie), (await artifact(owner)).id), "owner")).toBe(viewerId);
  expect(await expectSignedIn(resolveDataAccess(request(other.cookie), (await artifact(owner, "public")).id), "interact")).not.toBe(viewerId);

  const secondTenant = createId("tenant");
  await rbacQuery("INSERT INTO tenants(id,name) VALUES($1,$1)", [secondTenant]);
  await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [secondTenant, owner.user.id]);
  expect(await expectSignedIn(resolveDataAccess(request(owner.cookie), (await artifact(owner, "private", secondTenant)).id), "owner")).not.toBe(viewerId);
  await rbacQuery("UPDATE users SET email=$1 WHERE id=$2", [`renamed-${owner.user.email}`, owner.user.id]);
  await rotatePreviewSecret((await previewSecret()).revision, { kind: "token", userId: null });
  await closeDbForTests();
  expect(await expectSignedIn(resolveDataAccess(request(owner.cookie), site.id), "owner")).toBe(viewerId);

  await rbacQuery("DELETE FROM role_permissions WHERE role_id='owner' AND permission_code='site.data.write'");
  expect(await resolveDataAccess(request(owner.cookie), site.id)).toEqual({ level: "view", viewerId });
  await rbacQuery("DELETE FROM role_permissions WHERE role_id='owner' AND permission_code='site.data.read'");
  expect(await resolveDataAccess(request(owner.cookie), site.id)).toEqual(noAccess);
  await rbacQuery("INSERT INTO role_permissions(role_id,permission_code) VALUES('owner','site.data.read'),('owner','site.data.write')");
  await rbacQuery("INSERT INTO role_permissions(role_id,permission_code) VALUES('viewer','site.data.write')");
  try {
    const viewLink = await link(site, "view");
    expect(await resolveDataAccess(viewLink.request(), site.id)).toEqual(anonymousRead);
    await expectSignedIn(resolveDataAccess(viewLink.request(owner.cookie), site.id), "view");
  } finally {
    await rbacQuery("DELETE FROM role_permissions WHERE role_id='viewer' AND permission_code='site.data.write'");
  }
});
