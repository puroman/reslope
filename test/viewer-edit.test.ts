import { afterEach, expect, it, vi } from "vitest";
import { sharingAudiences, type SharingPolicy } from "@reslope/contracts/sharing-policy";
import { GET as tenantRead, PUT as tenantWrite } from "@/lib/application/account/tenant-viewer-access";
import { GET as readMain } from "@/lib/application/main-sharing";
import { PUT as changeSharing } from "@/lib/application/sharing";
import { status as connectorStatus, runNow } from "@/lib/application/site-connectors";
import { POST as saveEdit } from "@/lib/application/edit";
import { describePermissions } from "@/lib/authz";
import { readDirectory } from "@/lib/browse-service";
import { closeDbForTests, rbacQuery as sql } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createShare } from "@/lib/db-shares";
import { getSite, getSiteBySlug } from "@/lib/db-sites";
import { setMainLink, setSiteViewerAccess, setTenantViewerAccess, viewerMayEdit } from "@/lib/main-link";
import { createId } from "@/lib/metadata-model";
import { putTenantAdmin } from "@/lib/role-bindings";
import { mintSession } from "@/lib/session";
import { updateSettings } from "@/lib/settings";
import { canReadVersion, hashToken } from "@/lib/share";
import { createSite } from "@/lib/sites";
import type { Site } from "@/lib/types";
import { putUserSiteRole } from "./site-role";

const origin = "https://viewers.test";
afterEach(async () => {
  vi.unstubAllEnvs();
  // Every test shares the first workspace and the installation's settings.
  await sql("DELETE FROM tenant_viewer_access");
  await updateSettings({ defaultViewerAccess: null }, null);
  await closeDbForTests();
});

async function person(name = "member") {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId(name), email: `${createId(name)}@team.example`, emailVerified: true });
  const { cookie, session } = await mintSession(new Request(origin), user.id);
  const request = (method = "GET", body?: object, query = "") => new Request(origin + "/" + query, {
    method, headers: { cookie: cookie.split(";")[0], origin, "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }),
  });
  return { id: user.id, session, request };
}
type Person = Awaited<ReturnType<typeof person>>;
const route = ({ slug }: Site) => ({ params: Promise.resolve({ slug }) });
const fresh = async (site: Site) => (await getSite(site.id))!;
const rights = async (who: Person | null, site: Site) => describePermissions(who ? who.request() : new Request(origin), await fresh(site));
const open = (site: Site, audience: SharingPolicy["audience"]) =>
  setMainLink(sql, site, { audience, comments: true }, { source: "manual", sourceId: null }, { userId: site.ownerId });
async function edit(who: Person, site: Site, body: object = { content: "<h1>Changed</h1>" }) {
  const { currentVersionId } = await fresh(site);
  return saveEdit(who.request("POST", body, `?expected_version=${currentVersionId}`), route(site));
}
async function shared(audience: SharingPolicy["audience"] = "login") {
  const owner = await person("owner"), member = await person();
  const { site } = await createSite({ mode: "paste", html: "<h1>First</h1>" }, { ownerId: owner.id });
  await open(site, audience);
  return { owner, member, site: await fresh(site) };
}

it("lets signed-in people edit wherever the main link admits their account, in requests and lists alike", async () => {
  const { member, site } = await shared();
  const guest = await person("guest");
  await sql("UPDATE users SET guest_since=1 WHERE id=$1", [guest.id]);
  for (const audience of sharingAudiences) {
    await open(site, audience);
    const expected = ["tenant", "login", "anyone", "public"].includes(audience);
    expect((await rights(member, site)).canEditContent, audience).toBe(expected);
    expect((await rights(guest, site)).canEditContent, audience).toBe(false);
    expect((await rights(null, site)).canEditContent, audience).toBe(false);
    if (!["tenant", "login"].includes(audience)) continue;
    const page = await readDirectory({ userId: member.id }, { scope: "collab", q: "", folder: "all", sort: "updated", page: 0 });
    expect(page.permissions[site.slug], audience).toMatchObject({ canEditContent: true, canReadSource: true, canRename: false, canManageSharing: false });
  }
});

it("commits a viewer's edit under their name and leaves the rest to the owner", async () => {
  const { member, site } = await shared();
  expect((await edit(member, site)).status).toBe(200);
  const now = await fresh(site);
  expect(now.currentVersionId).not.toBe(site.currentVersionId);
  expect((await sql("SELECT actor_user_id FROM audit_log WHERE version_id=$1 AND action<>'official.set'", [now.currentVersionId]))[0].actor_user_id).toBe(member.id);
  expect(await rights(member, site)).toMatchObject({
    canEditContent: true, canReadSource: true, canRename: false, canRollback: false, canManageSharing: false,
    canManageLifecycle: false, canManageGrants: false, canDelete: false, canReadAudit: false,
  });
  expect(await canReadVersion(member.request(), now, site.currentVersionId)).toBe(false);
});

it("prefers the artifact's choice, then the workspace's, then the installation's", async () => {
  const { member, owner, site } = await shared();
  const may = async () => viewerMayEdit(await fresh(site), member.id);
  expect(await may()).toBe(true);
  await updateSettings({ defaultViewerAccess: "view" }, null);
  expect(await may()).toBe(false);
  // Another server that still caches the old setting must refuse as well.
  await sql("UPDATE settings SET value=$1 WHERE key='defaultViewerAccess'", [JSON.stringify("edit")]);
  expect(await may()).toBe(true);
  await sql("UPDATE settings SET value=$1 WHERE key='defaultViewerAccess'", [JSON.stringify("view")]);
  expect(await may()).toBe(false);
  await setTenantViewerAccess(sql, site.tenantId, "edit", null);
  expect(await may()).toBe(true);
  await setSiteViewerAccess(sql, site, "view", { userId: owner.id });
  expect(await may()).toBe(false);
  expect((await edit(member, site)).status).toBe(403);
  await setTenantViewerAccess(sql, site.tenantId, "view", null);
  await setSiteViewerAccess(sql, site, "edit", { userId: owner.id });
  expect(await may()).toBe(true);
  await setSiteViewerAccess(sql, site, "inherit", { userId: owner.id });
  expect(await may()).toBe(false);
});

it("reads the installation default from the environment", async () => {
  vi.stubEnv("RESLOPE_DEFAULT_VIEWER_ACCESS", "view");
  const { member, owner, site } = await shared();
  expect((await rights(member, site)).canEditContent).toBe(false);
  expect(await (await readMain(owner.request(), route(site))).json()).toMatchObject({ viewerAccess: { choice: "inherit", effective: "view", source: "installation" } });
});

it("keeps capabilities and connectors with the owner and editors", async () => {
  const { member, owner, site } = await shared();
  const capabilities = { db: {} };
  expect((await edit(member, site, { content: "<h1>Rules</h1>", capabilities })).status).toBe(403);
  expect((await fresh(site)).currentVersionId).toBe(site.currentVersionId);
  expect((await edit(owner, site, { content: "<h1>Rules</h1>", capabilities })).status).toBe(200);
  expect((await edit(member, site, { content: "<h1>Text</h1>", capabilities })).status).toBe(200);
  expect((await edit(member, site, { capabilities: {} })).status).toBe(403);
  expect((await connectorStatus(member.request(), site.slug)).status).toBe(403);
  expect((await connectorStatus(owner.request(), site.slug)).status).toBe(200);
  expect((await runNow(member.request("POST"), site.slug, "any")).status).toBe(403);
});

it("does not widen a named role or a view link on a private artifact, or an artifact that was taken down", async () => {
  const { member, owner, site } = await shared("private");
  await putUserSiteRole(sql, site.id, member.id, "viewer", owner.id);
  expect((await rights(member, site)).canEditContent).toBe(false);
  const outsider = await person("outsider"), token = createId("token");
  await createShare({ id: createId("link"), siteId: site.id, policy: "login", mode: "view", tokenHash: hashToken(token), versionId: null,
    passcodeHash: null, label: null, createdBy: owner.id, createdAnonId: null, expiresAt: null });
  const visit = outsider.request();
  visit.headers.set("x-artifact-share", token);
  expect((await describePermissions(visit, await fresh(site))).canEditContent).toBe(false);
  await open(site, "login");
  expect((await rights(member, site)).canEditContent).toBe(true);
  await sql("UPDATE sites SET taken_down_at=1 WHERE id=$1", [site.id]);
  expect((await rights(member, site)).canEditContent).toBe(false);
  expect((await edit(member, site)).status).toBe(403);
});

it("lets only sharing managers choose for an artifact and only administrators for a workspace", async () => {
  const { member, owner, site } = await shared();
  const choose = async (who: Person, body: object) => changeSharing(who.request("PUT", body), route(site));
  expect((await choose(member, { viewerAccess: "edit" })).status).toBe(403);
  expect((await choose(owner, {})).status).toBe(400);
  expect(await (await choose(owner, { viewerAccess: "view", visibility: "unlisted" })).json())
    .toMatchObject({ access: "unlisted", viewerAccess: { choice: "view", effective: "view", source: "artifact" } });
  expect((await rights(member, site)).canEditContent).toBe(false);
  const tenant = { params: Promise.resolve({ workspaceId: site.tenantId }) };
  expect((await tenantRead(member.request(), tenant)).status).toBe(403);
  expect((await tenantWrite(member.request("PUT", { viewerAccess: "view" }), tenant)).status).toBe(403);
  await putTenantAdmin(sql, site.tenantId, owner.id, true, null);
  expect(await (await tenantWrite(owner.request("PUT", { viewerAccess: "view" }), tenant)).json())
    .toEqual({ choice: "view", effective: "view", inherited: "edit", source: "organization" });
  expect((await tenantWrite(owner.request("PUT", { viewerAccess: "comment" }), tenant)).status).toBe(400);
});

it("starts new artifacts with comments off when the installation says so", async () => {
  vi.stubEnv("RESLOPE_DEFAULT_COMMENTS", "off");
  const owner = await person("owner");
  const { site } = await createSite({ mode: "paste", html: "quiet" }, { ownerId: owner.id });
  expect(await (await readMain(owner.request(), route((await getSiteBySlug(site.slug))!))).json()).toMatchObject({ policy: { comments: false } });
});
