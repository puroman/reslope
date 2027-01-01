import { expect, it, vi } from "vitest";
import { routes } from "../apps/api/src/http/listener";
import { createSite } from "@/lib/sites";
import { readSharePanel } from "@/lib/application/account/share-panel";
import { siteSharingChange } from "@/lib/application/main-sharing";
import { describePermissions } from "@/lib/authz";
import { readDirectory } from "@/lib/browse-service";
import { resolveDataAdmission } from "@/lib/data/levels";
import { searchSites } from "@/lib/lookup";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { rbacQuery } from "@/lib/db";
import { getSite, listSitesForCollaborator } from "@/lib/db-sites";
import { parseDirectoryQuery } from "@/lib/directory-query";
import { memberRole } from "@/lib/rbac-access";
import { canReadSite } from "@/lib/share";
import { configureLogin, publication, request, signIn, workspace, type Credentials } from "./fixtures/administration";

workspace();
const api = routes("", new AbortController().signal);
const call = (path: string, headers?: Credentials, method?: string, body?: unknown) =>
  api.request(request("/api/v1/" + path, headers, method, body));

async function club(title = "Club") {
  configureLogin();
  const owner = await signIn(), friend = await signIn(), other = await signIn();
  const { site: { id, slug } } = await createSite({ mode: "paste", title, html: "<h1>Club</h1>", capabilities: { db: {} } }, {
    ownerId: owner.id, tenantId: "init",
  });
  await siteSharingChange(request("/", owner.headers), id, { action: "custom", policy: { audience: "private", comments: false } });
  const site = (await getSite(id))!;
  const endpoint = "artifacts/" + slug + "/app-access";
  const issue = (email = friend.email) => call(endpoint, owner.headers, "POST", { email });
  const access = async () => (await resolveDataAdmission(request("/", friend.headers), id))?.access.level;
  const library = async () => (await readDirectory({ userId: friend.id }, parseDirectoryQuery(new URLSearchParams(), "collab"))).sites.map(s => s.slug);
  async function invite() {
    const response = await issue();
    expect(response.status).toBe(201);
    const { token, id: inviteId } = await response.json();
    const link = "shares/" + token;
    const join = (headers = friend.headers, accountId = friend.id) => call(link + "/join", headers, "POST", { accountId });
    return { inviteId, link, join };
  }
  return { owner, friend, other, site, endpoint, issue, access, library, invite };
}

it("finds a six-term private app only while its invitation is accepted", async () => {
  const title = "紫色灯塔七十四";
  const { owner, friend, other, site, endpoint, invite } = await club(title);
  await flushAfterResponseForTests();
  const { inviteId, join } = await invite();
  const find = (userId: string) => searchSites({ userId }, title, 10);
  expect(await find(friend.id)).toEqual([]);
  expect((await join()).ok).toBe(true);
  expect(await find(friend.id)).toMatchObject([{ slug: site.slug, matched: "all", relationship: "collaborating" }]);
  expect(await find(other.id)).toEqual([]);
  expect((await call(endpoint, owner.headers, "DELETE", { inviteId })).ok).toBe(true);
  expect(await find(friend.id)).toEqual([]);
});

it("asks the named account to join, gives just one app and removes access on revocation", async () => {
  const { owner, friend, other, site, endpoint, invite, access, library } = await club();
  await publication({ ownerId: owner.id, tenantId: "init" });
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [friend.id]);
  const { inviteId, link, join } = await invite();
  expect(await (await call(link)).json()).toEqual({ kind: "login" });
  expect(await (await call(link, other.headers)).json()).toEqual({ kind: "forbidden", account: other.email });
  expect((await join(other.headers, other.id)).status).toBe(403);
  expect((await join(friend.headers, other.id)).status).toBe(409);
  expect((await join({ ...friend.headers, origin: "https://cross.example" })).ok).toBe(false);
  expect(await (await call(link, friend.headers)).json()).toMatchObject({ kind: "invitation", accountId: friend.id, title: site.title });
  const save = () => call("artifacts/" + site.slug + "/data/write", { ...friend.headers, "idempotency-key": "one" },
    "POST", { action: "set", path: "runs/one", data: { minutes: 21 } });
  expect(await access()).toBeUndefined();
  expect((await save()).status).toBe(404);
  expect(await library()).toEqual([]);
  expect(await (await join()).json()).toEqual({ slug: site.slug });
  expect((await join()).ok).toBe(true);
  expect(await access()).toBe("interact");
  expect((await save()).status).toBe(200);
  expect(await memberRole(site.tenantId, friend.id)).toBeNull();
  expect(await library()).toEqual([site.slug]);
  expect((await listSitesForCollaborator(friend.id)).map(s => s.slug)).toEqual([site.slug]);
  const metadata = async (headers: Credentials) => (await call("artifacts/" + site.slug + "?view=metadata&controls=reader", headers)).json();
  expect(await metadata(friend.headers)).toMatchObject({ appMember: true, discussion: { userId: friend.id }, permissions: { canEditContent: false } });
  expect(await metadata(owner.headers)).not.toHaveProperty("appMember");
  const ticket = await call("artifacts/" + site.slug + "/launch", friend.headers);
  expect(ticket.ok).toBe(true);
  const { id, account } = await ticket.json();
  const reopen = (headers: Credentials) => call("launch/" + id + "/" + account, headers);
  expect((await reopen(friend.headers)).ok).toBe(true);
  expect((await reopen(owner.headers)).status).toBe(404);
  expect((await call("me/pins/" + site.slug, friend.headers, "PUT")).ok).toBe(true);
  expect(await metadata(friend.headers)).toMatchObject({ details: { pinned: true } });
  const reader = request("/", friend.headers);
  expect(await describePermissions(reader, site)).toMatchObject({ canEditContent: false, canManageGrants: false, canManageSharing: false, canReadSource: false });
  expect(await readSharePanel(reader, site)).toMatchObject({ appMember: true, bindings: [] });
  expect((await call(endpoint, friend.headers, "POST", { email: other.email })).status).toBe(403);
  expect((await call(endpoint, friend.headers, "DELETE", { inviteId })).status).toBe(403);
  expect((await call(endpoint, owner.headers, "DELETE", { inviteId })).ok).toBe(true);
  expect((await reopen(friend.headers)).status).toBe(404);
  expect(await access()).toBeUndefined();
  expect(await library()).toEqual([]);
  expect((await save()).status).toBe(404);
  expect((await join()).ok).toBe(false);
});

it("keeps one revocable membership when the invited account changes its verified address", async () => {
  const { friend, invite, issue, access } = await club();
  const { join } = await invite();
  expect((await join()).ok).toBe(true);
  const changed = "changed@example.org";
  await rbacQuery("UPDATE users SET email=$1 WHERE id=$2", [changed, friend.id]);
  expect(await access()).toBe("interact");
  expect((await issue(changed)).status).toBe(409);
});

it("lets a player leave without an old link restoring access, including when Stop all sharing is used", async () => {
  const { owner, friend, endpoint, site, invite, access } = await club();
  const { join } = await invite();
  expect((await join()).ok).toBe(true);
  expect((await call(endpoint, friend.headers, "DELETE", { accountId: owner.id })).status).toBe(409);
  expect(await access()).toBe("interact");
  expect((await call(endpoint, friend.headers, "DELETE", { accountId: friend.id })).ok).toBe(true);
  expect(await canReadSite(request("/", friend.headers), site)).toBe(false);
  expect((await join()).ok).toBe(false);
  const again = await invite();
  expect((await again.join()).ok).toBe(true);
  await siteSharingChange(request("/", owner.headers), site.id, { action: "stop" });
  expect(await access()).toBeUndefined();
  expect((await again.join()).ok).toBe(false);
});

it("requires a live invitation, an active workspace and a verified address allowed by sign-in policy", async () => {
  const { friend, issue, invite, site, access } = await club();
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "example.org");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "0");
  expect((await issue("blocked@outside.test")).status).toBe(403);
  const { join, link } = await invite();
  expect(await (await call(link, friend.headers)).json()).toMatchObject({ kind: "invitation" });
  await rbacQuery("UPDATE users SET email_verified=FALSE WHERE id=$1", [friend.id]);
  expect((await join()).ok).toBe(false);
  await rbacQuery("UPDATE users SET email_verified=TRUE WHERE id=$1", [friend.id]);
  await rbacQuery("UPDATE app_invitations SET expires_at=1 WHERE site_id=$1", [site.id]);
  expect(await (await call(link, friend.headers)).json()).toEqual({ kind: "gone" });
  expect((await join()).ok).toBe(false);
  const again = await invite();
  expect((await again.join()).ok).toBe(true);
  await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id=$1", [site.tenantId]);
  expect(await access()).toBeUndefined();
  expect((await again.join()).ok).toBe(false);
});
