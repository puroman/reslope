import { afterEach, expect, it, vi } from "vitest";
import { apiAuditContext } from "@/lib/audit";
import { closeDbForTests, rbacQuery as sql } from "@/lib/db";
import { upsertUser, revokeUserSessions } from "@/lib/db-accounts";
import { getSite, getSiteBySlug, listSiteSummaries } from "@/lib/db-sites";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { createSite, editSite } from "@/lib/sites";
import { canReadSite, resolveShareAccess, hashToken } from "@/lib/share";
import { getSiteSharing } from "@/lib/main-link";
import { mintSession, resolveSession } from "@/lib/session";
import { accountSiteRole } from "@/lib/rbac-access";
import { putTenantAdmin } from "@/lib/role-bindings";
import { readDirectory } from "@/lib/browse-service";
import { searchSites } from "@/lib/lookup";
import { createUserFolder, assignUserSite, importFolderState } from "@/lib/filing-service";
import { describePermissions } from "@/lib/authz";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { resolveCommentAccess } from "@/lib/comments/access";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { authorizePreview } from "@/lib/preview-access";
import * as publication from "@/lib/publication-service";
import * as main from "@/lib/application/main-sharing";
import * as preferences from "@/lib/application/account/sharing-preferences";
import { scopeChange, getScope, moveSharing } from "@/lib/application/account/sharing-scopes";
import { sharingCollection } from "@/lib/application/collection-reader";
import { GET as preview } from "@/lib/application/preview-file";
import { POST as invite } from "@/lib/application/shares";
import { POST as fork } from "@/lib/application/fork";
import { POST as transfer } from "@/lib/application/site-ownership";
import { PATCH as discussions } from "@/lib/application/comment-settings";
import type { Site } from "@/lib/types";
import { insertVersion, inviteGuest, revokeShare } from "./fixtures/stored";
import { putUserSiteRole } from "./site-role";
import { testAudit, readVersionFile } from "./helpers";

const origin = "https://sharing.test";
const visitor = () => new Request(origin);
const deployment = (value: string) => vi.stubEnv("RESLOPE_DEFAULT_VISIBILITY", value);
const route = ({ slug }: Site) => ({ params: Promise.resolve({ slug }) });
const latest = async (site: Site) => (await getSite(site.id))!;
const readable = async (site: Site, request = visitor()) => canReadSite(request, await latest(site));
const discover = () => readDirectory({}, { scope: "public", q: "", folder: "all", sort: "updated", page: 0 });
const discussion = (site: Site, request: Request) => resolveCommentAccess(request, site, {
  entry: { kind: "main" }, siteId: site.id, versionId: site.currentVersionId,
});
const closed = { audience: "private", comments: false } as const;
const team = { audience: "tenant", comments: true } as const;
const signedIn = { audience: "login", comments: false } as const;
const open = { audience: "anyone", comments: true } as const;
const stop = { enabled: false };
type Policy = NonNullable<Parameters<typeof main.siteSharingChange>[2]["policy"]>;
const follow = (policy: Policy) => ({ enabled: true, policy });
type Folder = string | null;

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeDbForTests();
});

async function member() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("user"),
    email: createId("mail") + "@test.example", emailVerified: true });
  const { id } = user, session = await mintSession(visitor(), id);
  const cookie = session.cookie.split(";")[0];
  const request = new Request(origin + "/api/v1/me/sharing", { method: "POST", headers: { cookie, origin } });
  const json = (body: object, method = "POST") => new Request(request.url, {
    method, headers: { cookie, origin, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const publish = async (html: string, title?: string) =>
    (await createSite({ mode: "paste", html, ...(title ? { title } : {}) }, { ownerId: id })).site;
  const official = (html: string) => createSite({ mode: "paste", html, official: true }, { ownerId: id },
    apiAuditContext(request, { kind: "user", userId: id, anonId: null }));
  const folder = async (name: string) => (await createUserFolder(id, name)).id;
  const file = (site: Site, key: string) => assignUserSite(id, site.slug, key, async () => true);
  const settings = (key: Folder = null) => getScope(request, key);
  const inspect = (key: Folder, input: object) => scopeChange(request, key, input);
  async function apply(key: Folder, input: object) {
    const plan = await inspect(key, input);
    await inspect(key, { ...input, confirmation: plan.confirmation });
    return plan;
  }
  async function move(site: Site, key: Folder) {
    const { confirmation } = await moveSharing(request, [site.slug], key);
    await moveSharing(request, [site.slug], key, confirmation);
  }
  const custom = (site: Site, policy: Policy) => main.siteSharingChange(request, site.id, { action: "custom", policy });
  const disable = (site: Site) => main.siteSharingChange(request, site.id, { action: "stop" });
  const prefer = (value: Policy | null, tenant = "init") => preferences.setSharingPreference(request, tenant, value);
  const token = async (key: Folder = null) => (await settings(key)).url!.split("/").pop()!;
  return { id, user, cookie, request, json, publish, official, folder, file, settings, inspect, apply, move, custom, disable, prefer, token };
}

async function join(user: string, id: string, name: string, only = false) {
  await sql("INSERT INTO tenants(id,name) VALUES($1,$2)", [id, name]);
  if (only) await sql("DELETE FROM tenant_members WHERE user_id=$1", [user]);
  await sql("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [id, user]);
}

it.each([false, true])("requires fresh consent to resume inheritance for folder=%s", async folder => {
  const a = await member(), site = await a.publish("Independent settings");
  const key = folder ? await a.folder("Concurrent changes") : null;
  if (key) await a.file(site, key);
  await a.apply(key, follow(closed));
  const opened = await a.settings(key);
  expect(await a.inspect(key, follow({ ...closed, comments: true }))).toMatchObject({
    requiresConfirmation: false, scope: { enabled: true, revision: opened.revision },
  });
  await a.custom(site, closed);
  await a.apply(key, { ...stop, policy: closed });
  const current = await a.settings(key);
  expect(current.revision).toBeGreaterThan(opened.revision);
  const next = await a.inspect(key, follow(closed));
  expect(next).toMatchObject({
    requiresConfirmation: true, scope: { enabled: false, revision: current.revision },
    items: [{ changed: false, source: folder ? "folder" : "all" }],
  });
  expect(await getSiteSharing(site)).toMatchObject({ source: "manual", policy: closed });
  await a.apply(key, follow(closed));
  await expect(a.inspect(key, { ...follow(closed), confirmation: next.confirmation })).rejects.toThrow("Sharing changed");
});

it("keeps saved team policy when organization selection is unavailable", async () => {
  const a = await member(), keys = [null, await a.folder("Team folder")];
  for (const key of keys) expect(await a.settings(key)).toMatchObject({ canSelectOrganization: false, policy: { audience: "private" } });
  await a.apply(null, follow(team));
  expect(await a.settings()).toMatchObject({ canSelectOrganization: false, policy: team });
  await join(a.id, "scope-team", "Team");
  await sql("UPDATE users SET tenant_id='scope-team' WHERE id=$1", [a.id]);
  for (const key of keys) expect(await a.settings(key)).toMatchObject({ canSelectOrganization: true });
});

it("uses the personal default at publication time", async () => {
  deployment("private");
  const a = await member(), b = await member(), old = await a.publish("old");
  await a.prefer(team);
  const recent = await a.publish("new");
  expect(await readable(recent, b.request)).toBe(true);
  expect(await canReadSite(b.request, old)).toBe(false);
  await a.prefer(closed);
  expect((await getSiteSharing(recent)).policy).toEqual(team);
});

it("saves a default only over the one that the person saw", async () => {
  const a = await member(), tenant = createId("tenant");
  await join(a.id, tenant, "Seen");
  await putTenantAdmin(sql, tenant, a.id, true, a.id);
  const address = origin + "/api/v1/me/sharing/preferences";
  const seen = async (): Promise<string> => (await (await preferences.GET(new Request(`${address}?tenantId=${tenant}`, { headers: a.request.headers }))).json()).revision;
  const save = (policy: Policy | null, expectedRevision?: string) =>
    preferences.PUT(new Request(address, { method: "PUT", headers: a.request.headers, body: JSON.stringify({ tenantId: tenant, policy, expectedRevision }) }));
  const first = await seen(), answer = await save(closed, first);
  expect([answer.status, (await answer.json()).revision]).toEqual([200, await seen()]);
  expect((await save(team, first)).status).toBe(409);
  expect((await preferences.getSharingPreference(a.request, tenant)).policy).toEqual(closed);
  // The workspace's own default is part of what was on the screen.
  const second = await seen();
  await preferences.setSharingPreference(a.request, tenant, signedIn, true);
  expect((await save(null, second)).status).toBe(409);
  const race = await seen();
  const results = await Promise.all([save(team, race), save(signedIn, race)]);
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
  expect((await save(null)).status).toBe(200);
});

it("isolates preferences by tenant and resumes inheritance on reset", async () => {
  const a = await member(), tenant = createId("tenant");
  const read = (key = tenant) => preferences.getSharingPreference(a.request, key);
  await join(a.id, tenant, "Default test");
  await putTenantAdmin(sql, tenant, a.id, true, a.id);
  await preferences.setSharingPreference(a.request, tenant, team, true);
  expect(await read()).toMatchObject({ inherited: true, policy: team });
  await a.prefer(closed, tenant);
  await join(a.id, "two", "Two");
  expect((await read("two")).inherited).toBe(true);
  expect((await read()).policy).toEqual(closed);
  await a.prefer(null, tenant);
  expect((await read()).policy).toEqual(team);
});
it("identifies the actual publishing tenant even when disabled", async () => {
  const a = await member(), id = createId("tenant"), name = "ZZ default";
  await join(a.id, id, name);
  await sql("UPDATE users SET tenant_id=$1 WHERE id=$2", [id, a.id]);
  const read = async () => (await preferences.GET(new Request(origin + "/api/v1/me/sharing/preferences", { headers: a.request.headers }))).json();
  const result = await read();
  expect(result.tenants).toHaveLength(2);
  expect(result.defaultTenant).toEqual({ id, name, disabledAt: null });
  await sql("UPDATE tenants SET disabled_at=1 WHERE id=$1", [id]);
  expect((await read()).defaultTenant).toEqual({ id, name, disabledAt: 1 });
});

it("retains a manual change until a confirmed move and restores the latest preference on stop", async () => {
  const a = await member(), site = await a.publish("doc"), key = await a.folder("Project");
  await a.file(site, key);
  await a.apply(key, follow(team));
  expect((await getSiteSharing(site)).source).toBe("folder");
  await a.custom(site, closed);
  await a.apply(key, follow(signedIn));
  expect((await getSiteSharing(site)).policy).toEqual(closed);
  for (const target of [null, key]) await a.move(site, target);
  expect((await getSiteSharing(site)).source).toBe("folder");
  await a.prefer(team);
  await a.apply(key, stop);
  const state = await getSiteSharing(site);
  expect(state.policy).toEqual(team);
  expect(state.source).toBe("default");
});
it("refuses readers from another tenant until the owner changes access to login", async () => {
  const a = await member(), b = await member();
  await join(b.id, "other", "Other", true);
  await a.prefer(team);
  const site = await a.publish("doc");
  expect(await readable(site, b.request)).toBe(false);
  await a.custom(site, { ...signedIn, comments: true });
  expect(await readable(site, b.request)).toBe(true);
  expect(await readable(site)).toBe(false);
});
it("denies anonymous reads of documents shared with signed-in accounts", async () => {
  const a = await member();
  await a.prefer(team);
  const site = await a.publish("doc");
  await a.custom(site, { ...signedIn, comments: true });
  expect(await readable(site)).toBe(false);
});

it("excludes other owners and gives a folder priority over collection settings", async () => {
  const a = await member(), b = await member(), key = await a.folder("Mixed");
  const mine = await a.publish("owned"), theirs = await b.publish("other");
  await putUserSiteRole(sql, theirs.id, a.id, "editor", b.id);
  for (const site of [mine, theirs]) await a.file(site, key);
  expect((await a.apply(key, follow(team))).excluded).toBe(1);
  expect((await a.apply(null, follow(signedIn))).items).toHaveLength(0);
  expect((await getSiteSharing(mine)).policy).toEqual(team);
  expect((await getSiteSharing(await a.publish("new"))).source).toBe("all");
  await a.apply(key, stop);
  expect((await getSiteSharing(mine)).source).toBe("all");
  expect((await getSiteSharing(theirs)).source).toBe("default");
});

it.each(["old preview", "other owner", "tenant default", "foreign origin"])("refuses changes from %s", async kind => {
  const a = await member(), b = await member(), site = await a.publish("doc");
  const { confirmation } = await a.inspect(null, follow(team));
  await a.custom(site, closed);
  if (kind === "old preview") await expect(a.inspect(null, { ...follow(team), confirmation })).rejects.toMatchObject({ statusCode: 409 });
  if (kind === "other owner") await expect(b.custom(site, team)).rejects.toThrow();
  if (kind === "tenant default") await expect(preferences.setSharingPreference(b.request, "init", team, true)).rejects.toThrow();
  if (kind === "foreign origin") {
    const cross = new Request(origin, { method: "POST", headers: { origin: "https://evil.test", cookie: a.cookie } });
    await expect(preferences.setSharingPreference(cross, "init", team)).rejects.toThrow();
  }
});

it("lets readers comment but never moderate, and edit only where viewers may, and preserves reads when paused", async () => {
  const a = await member(), b = await member(), site = await a.publish("doc");
  const permissions = async () => describeCommentPermissions(await discussion(site, b.request));
  await a.custom(site, { ...signedIn, comments: true });
  expect(await permissions()).toMatchObject({ canRead: true, canCreate: true, canModerate: false });
  expect((await describePermissions(b.request, await latest(site))).canEditContent).toBe(true);
  vi.stubEnv("RESLOPE_DEFAULT_VIEWER_ACCESS", "view");
  expect((await describePermissions(b.request, await latest(site))).canEditContent).toBe(false);
  await a.custom(site, signedIn);
  expect(await permissions()).toMatchObject({ canRead: true, canCreate: false });
});

it.each(["assignment", "import", "confirmed move"])("checks a shared folder during %s", async mode => {
  const a = await member(), site = await a.publish("doc"), key = await a.folder("Shared");
  await a.apply(key, follow(team));
  if (mode === "assignment") {
    await expect(a.file(site, key)).rejects.toMatchObject({ statusCode: 409 });
  } else if (mode === "import") {
    const { report, state } = await importFolderState(a.id, {
      folders: [{ id: "local", name: "Shared", createdAt: 1 }], assign: { [site.slug]: "local" },
    });
    expect(report.sitesSkipped).toBe(1);
    expect(state.assign[site.slug]).toBeUndefined();
  } else {
    await a.move(site, key);
    await a.prefer(signedIn);
    await a.apply(key, { ...stop, deleteFolder: true });
    expect((await getSiteSharing(site)).policy).toEqual(signedIn);
    expect(await sql("SELECT * FROM folder_assignments WHERE site_id=$1", [site.id])).toHaveLength(0);
  }
});

it("retires old collection URLs and rechecks membership before saving", async () => {
  const a = await member(), site = await a.publish("doc");
  await a.apply(null, follow(team));
  const previous = (await a.settings()).url!;
  await a.apply(null, stop);
  await a.apply(null, follow(team));
  expect((await a.settings()).url).not.toBe(previous);
  expect((await sharingCollection(a.request, previous.split("/").pop()!)).state).toBe("unavailable");
  const { confirmation } = await a.inspect(null, follow(closed));
  await sql("DELETE FROM tenant_members WHERE user_id=$1", [a.id]);
  await expect(a.inspect(null, { ...follow(closed), confirmation })).rejects.toMatchObject({ statusCode: 409 });
  expect((await getSiteSharing(site)).policy).toEqual(team);
});

async function independent(site: Site, request: Request) {
  const response = await invite(request, route(site));
  expect(response.status).toBe(201);
  const { token } = await response.json();
  return async () => (await resolveShareAccess(visitor(), token)).ok;
}
it("conceals a hidden title while an independent link works, then stops both link and viewer access", async () => {
  const a = await member(), b = await member(), site = await a.publish("Secret", "Secret title");
  const valid = await independent(site, new Request(origin, {
    method: "POST", headers: a.request.headers, body: JSON.stringify({ policy: "public" }),
  }));
  await a.apply(null, follow(closed));
  const collection = await sharingCollection(b.request, await a.token());
  expect(collection.state).toBe("empty");
  expect(JSON.stringify(collection)).not.toContain("Secret title");
  expect(await valid()).toBe(true);
  await putUserSiteRole(sql, site.id, b.id, "viewer", a.id);
  expect(await readable(site, b.request)).toBe(true);
  await a.disable(site);
  expect(await readable(site, b.request)).toBe(false);
  expect(await valid()).toBe(false);
});
it.each(["manual", "default"])("can revoke independent access from a %s policy", async source => {
  const a = await member(), site = await a.publish("Private document");
  if (source === "manual") await a.custom(site, closed);
  const valid = await independent(site, a.json({ policy: "public" }));
  const inspect = async () => (await main.GET(a.request, route(site))).json();
  expect(await inspect()).toMatchObject({ source, links: 1, pending: false, canStop: true });
  expect((await main.PUT(a.json({ action: "stop" }, "PUT"), route(site))).status).toBe(200);
  expect(await inspect()).toMatchObject({ links: 0, pending: false });
  expect(await valid()).toBe(false);
});

it("lists only owner folders with readable items and tracks renames and moves", async () => {
  const a = await member(), b = await member();
  const shown = await a.folder("Shown"), hidden = await a.folder("Secret folder");
  const other = await createUserFolder(b.id, "Visitor classification");
  const first = await a.publish("first"), secret = await a.publish("secret");
  await a.file(first, shown);
  await a.file(secret, hidden);
  const input = follow({ ...open, comments: false });
  await a.apply(null, input);
  await a.disable(secret);
  const token = await a.token(), all = await sharingCollection(visitor(), token);
  expect(all.folders).toEqual([{ id: shown, name: "Shown", count: 1 }]);
  expect(all.items.find(item => item.slug === first.slug)?.folderId).toBe(shown);
  for (const text of [hidden, other.name]) expect(JSON.stringify(all)).not.toContain(text);
  await a.apply(shown, input);
  const folder = await sharingCollection(visitor(), await a.token(shown));
  expect(folder.folders).toEqual([]);
  expect(folder.items.map(item => item.slug)).toEqual([first.slug]);
  const read = () => sharingCollection(b.request, token);
  await sql("UPDATE folders SET name=$1 WHERE id=$2", ["Renamed folder", shown]);
  expect((await read()).folders?.[0].name).toBe("Renamed folder");
  await sql("DELETE FROM folder_assignments WHERE folder_id=$1", [shown]);
  const moved = await read();
  expect(moved.folders).toEqual([]);
  expect(moved.items[0].folderId).toBeNull();
});

it.each(["anyone", "private"] as const)("keeps an official upload under a %s preference", async audience => {
  const a = await member();
  await a.prefer({ audience, comments: true });
  deployment("unlisted");
  const { site, version } = await a.official("<h1>Official</h1>");
  expect((await latest(site)).officialVersionId).toBe(version.id);
});
it("publishes an official version immediately without a review queue", async () => {
  const a = await member();
  await a.prefer(open);
  const { site, version } = await a.official("Immediate publication"), saved = await latest(site);
  expect(saved.officialVersionId).toBe(version.id);
  expect(await getSiteSharing(saved)).toMatchObject({ pending: false, policy: open });
  expect(await canReadSite(visitor(), saved)).toBe(true);
  expect(await sql("SELECT id FROM schema_migrations ORDER BY id")).toEqual([{ id: "0001-reslope" }]);
  const tables = await sql(process.env.RESLOPE_DB_DRIVER === "postgres"
    ? "SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema()"
    : "SELECT name FROM sqlite_master WHERE type='table'");
  const names = tables.map(row => String(row.name));
  for (const absent of ["content_reviews", "exposure_requests", "moderation_jobs", "moderation_notifications"]) {
    expect(names).not.toContain(absent);
  }
});

type Actor = Awaited<ReturnType<typeof member>>;
async function privateCopy(site: Site, request: Request) {
  const result = await fork(request, route(site));
  expect(result.status).toBe(200);
  const copy = (await getSiteBySlug((await result.json()).slug))!;
  expect(copy.visibility).toBe("private");
  expect(await canReadSite(visitor(), copy)).toBe(false);
  return copy;
}
async function revokeWhileDown(a: Actor, site: Site) {
  await sql("UPDATE sites SET taken_down_at=1 WHERE id=$1", [site.id]);
  await a.apply(null, stop);
  await sql("UPDATE sites SET taken_down_at=NULL WHERE id=$1", [site.id]);
}
async function retired(audience: "anyone" | "public") {
  deployment("private");
  const a = await member(), site = await a.publish("<h1>Revoked scope</h1>");
  await a.apply(null, follow({ audience, comments: true }));
  await revokeWhileDown(a, site);
  expect(await readable(site)).toBe(false);
  return { a, site };
}

it.each(["default", "all"])("keeps a private source closed despite permissive %s sharing", async mode => {
  deployment("private");
  const a = await member(), source = await a.publish("private source");
  if (mode === "default") await a.prefer(open);
  else {
    await a.apply(null, follow(open));
    await a.custom(source, closed);
  }
  const copy = await privateCopy(source, new Request(origin, { method: "POST", headers: a.request.headers }));
  expect((await getSiteSharing(copy)).source).toBe("manual");
});

for (const audience of ["anyone", "public"] as const) {
  it.each(["transfer", "comments"])("keeps former " + audience + " access closed after %s", async action => {
    const { a, site } = await retired(audience);
    if (action === "transfer") {
      const recipient = await member();
      expect((await transfer(a.json({ email: recipient.user.email }), route(site))).status).toBe(200);
      expect((await latest(site)).ownerId).toBe(recipient.id);
    } else {
      expect((await discussions(a.json({ mainPolicy: "off" }, "PATCH"), route(site))).status).toBe(200);
      expect((await getSiteSharing(await latest(site))).policy.audience).toBe("private");
    }
    expect((await latest(site)).visibility).toBe("private");
    expect(await readable(site)).toBe(false);
  });

  it.each([["unlisted", false], ["public", false], ["public", true]] as const)(
    "forks revoked " + audience + " content privately on %s deployments with preference %s", async (visibility, preference) => {
      const { a, site } = await retired(audience), content = "Private content after revocation";
      await editSite(site.slug, { content }, { ...testAudit(), authorizationRequest: a.request });
      deployment(visibility);
      if (preference) await a.prefer({ audience: "public", comments: true });
      const copy = await privateCopy(site, a.json({}));
      expect(await readVersionFile(copy.id, copy.currentVersionId, "index.html")).toBe(content);
    },
  );
}
it("checks privacy again if sharing stops during fork creation", async () => {
  deployment("public");
  const a = await member(), site = await a.publish("Source");
  await a.apply(null, follow({ audience: "public", comments: true }));
  const write = publication.insertSiteWithVersion;
  const hook = vi.spyOn(publication, "insertSiteWithVersion").mockImplementationOnce(async (...args) => {
    expect(args[0].visibility).toBe("public");
    await revokeWhileDown(a, site);
    return write(...args);
  });
  await privateCopy(site, a.json({}));
  expect(hook).toHaveBeenCalledOnce();
});

const blockers = ["taken_down_at", "deleted_at", "tenant", "membership"] as const;
async function unavailable(site: Site, owner: Actor, why: typeof blockers[number], blocked: boolean) {
  const value = blocked ? 1 : null;
  if (why === "tenant") return sql("UPDATE tenants SET disabled_at=$1 WHERE id=$2", [value, site.tenantId]);
  if (why === "membership") return sql(blocked
    ? "DELETE FROM tenant_members WHERE tenant_id=$1 AND user_id=$2"
    : "INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [site.tenantId, owner.id]);
  return sql("UPDATE sites SET " + why + "=$1 WHERE id=$2", [value, site.id]);
}

for (const why of blockers) for (const deleteFolder of [false, true]) {
  it.each(["login", "anyone", "public"] as const)(
    (deleteFolder ? "deleting" : "restarting") + " a folder keeps %s revoked after " + why, async audience => {
      deployment("private");
      const a = await member(), b = await member(), site = await a.publish("blocked follower");
      const key = await a.folder("Shared"), input = follow({ audience, comments: true });
      await a.file(site, key);
      await a.apply(key, input);
      await unavailable(site, a, why, true);
      try {
        await a.apply(key, { ...stop, deleteFolder });
        if (!deleteFolder) await a.apply(key, input);
      } finally {
        await unavailable(site, a, why, false);
      }
      const saved = await latest(site);
      for (const request of [b.request, visitor()]) expect(await canReadSite(request, saved)).toBe(false);
      expect((await discussion(saved, b.request)).canReadMainArtifact).toBe(false);
      expect(JSON.stringify(await discover())).not.toContain(site.slug);
      const [row] = await sql("SELECT audience,source_id FROM site_sharing_state WHERE site_id=$1", [site.id]);
      expect(row.audience).toBe(audience);
      expect(row.source_id).toBeNull();
      expect((await getSiteSharing(saved)).policy.audience).toBe("private");
      expect(await authorizePreview(visitor(), saved, null)).toBeNull();
      await putUserSiteRole(sql, site.id, b.id, "viewer", a.id);
      expect(await canReadSite(b.request, saved)).toBe(true);
      await main.siteSharingChange(a.request, site.id, { action: "follow" });
      expect((await getSiteSharing(await latest(site))).source).toBe(deleteFolder ? "default" : "folder");
    },
  );
}

it.each([
  ["public", null, true, true], ["unlisted", null, false, true], ["private", null, false, false],
  ["public", "taken_down_at", false, false], ["public", "deleted_at", false, false],
  ["public", "tenant", false, false], ["public", "scope", false, false],
] as const)("checks directory, search and direct reads for %s with restriction %s", async (visibility, restriction, listed, readable) => {
  const a = await member(), site = await a.publish("<h1>Boundarymatrix</h1>");
  await flushAfterResponseForTests();
  await sql("UPDATE sites SET visibility=$1 WHERE id=$2", [visibility, site.id]);
  if (restriction === "scope") {
    await sql("INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,source_id,revision,updated_at) VALUES($1,$2,'public',1,'all',NULL,1,$3)",
      [site.id, a.id, Date.now()]);
  } else if (restriction) await unavailable(site, a, restriction, true);
  try {
    const current = await latest(site);
    const lists = [await listSiteSummaries(), (await discover()).sites, await searchSites(undefined, "Boundarymatrix", 10)];
    for (const list of lists) expect(list.some(row => row.slug === site.slug)).toBe(listed);
    expect(await canReadSite(visitor(), current)).toBe(readable);
  } finally {
    if (restriction === "tenant") await unavailable(site, a, restriction, false);
  }
});

it.each([
  ["verified-email", true], ["unverified-email", false], ["direct-account", true],
  ["revoked", false], ["expired", false], ["disabled-user", false],
] as const)("applies the same %s decision to people links and their resource keys", async (mode, allowed) => {
  const a = await member(), b = await member(), site = await a.publish("Private bytes");
  await sql("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  const token = createId("token"), id = createId("share");
  await createShare({ id, policy: "people", tokenHash: hashToken(token), siteId: site.id, passcodeHash: null,
    label: null, createdBy: a.id, createdAnonId: null, expiresAt: null });
  const guest = mode === "direct-account" ? { userId: b.id } : { email: b.user.email!.toUpperCase() };
  await inviteGuest(id, guest, a.id);
  const request = new Request(origin, { headers: { cookie: b.cookie, "x-artifact-share": token } });
  const current = await latest(site), key = (await authorizePreview(request, current, null))?.key;
  expect(key).toBeTruthy();
  const reuse = () => authorizePreview(visitor(), current, key!);
  if (mode === "unverified-email" || mode === "direct-account") await sql("UPDATE users SET email_verified=FALSE WHERE id=$1", [b.id]);
  if (mode === "revoked") await revokeShare(id);
  if (mode === "expired") await sql("UPDATE site_shares SET expires_at=1 WHERE id=$1", [id]);
  if (mode === "disabled-user") {
    await sql("UPDATE users SET disabled_at=1 WHERE id=$1", [b.id]);
    expect(await reuse()).toBeNull();
    await revokeUserSessions(b.id);
  }
  expect((await resolveShareAccess(new Request(request), token)).ok).toBe(allowed);
  expect(Boolean(await reuse())).toBe(allowed);
});

it("supports a login default without allowing anonymous or explicitly private reads", async () => {
  vi.stubEnv("RESLOPE_DEFAULT_AUDIENCE", "login");
  deployment("private");
  const a = await member(), b = await member(), site = await a.publish("team doc");
  expect(await getSiteSharing(await latest(site))).toMatchObject({ source: "default", policy: { audience: "login" } });
  expect(await readable(site, b.request)).toBe(true);
  expect(await readable(site)).toBe(false);
  await a.custom(site, closed);
  expect(await readable(site, b.request)).toBe(false);
});
it("uses the current membership and account status for team search", async () => {
  const a = await member(), b = await member(), site = await a.publish("<h1>Teamsearchable pattern</h1>");
  await flushAfterResponseForTests();
  await sql("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  const set = (audience: string) => sql(
    "INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,source_id,revision,updated_at) VALUES($1,$2,$3,1,'manual',NULL,1,$4) ON CONFLICT (site_id) DO UPDATE SET audience=EXCLUDED.audience",
    [site.id, a.id, audience, Date.now()]);
  const result = async (userId?: string) =>
    (await searchSites(userId ? { userId } : undefined, "Teamsearchable", 10)).find(hit => hit.slug === site.slug);
  await set("login");
  expect((await result(b.id))?.relationship).toBe("team");
  expect((await result(a.id))?.relationship).toBe("owned");
  expect(await result()).toBeUndefined();
  await set("tenant");
  expect((await result(b.id))?.relationship).toBe("team");
  await unavailable(site, b, "membership", true);
  expect(await result(b.id)).toBeUndefined();
  await set("private");
  expect(await result(b.id)).toBeUndefined();
  await set("login");
  await sql("UPDATE users SET disabled_at=1 WHERE id=$1", [b.id]);
  expect(await result(b.id)).toBeUndefined();
});

const resources = {
  'index.html': '<html><head><link rel="stylesheet" href="style.css"></head><body><img src="image.svg"><script src="app.js"></script><a href="doc.pdf">PDF</a></body></html>',
  'style.css': 'body { color: rgb(12, 34, 56); }',
  'app.js': 'document.body.dataset.resourceLoaded = "yes";',
  'image.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>',
  'doc.pdf': '%PDF-1.4\n% resource fixture\n%%EOF',
};

async function resourceKey(audience: "tenant" | "login") {
  deployment("private");
  const a = await member(), b = await member();
  if (audience === "login") await join(b.id, createId("tenant"), "Other", true);
  const files = Object.entries(resources).map(([relpath, text]) => ({ relpath, bytes: new TextEncoder().encode(text) }));
  const { site } = await createSite({ mode: "folder", files }, { ownerId: a.id });
  await a.apply(null, follow({ audience, comments: true }));
  expect(await accountSiteRole(await latest(site), { userId: b.id })).toBeNull();
  const root = origin + "/api/preview/";
  const response = await preview(new Request(root + site.slug + "/", { headers: b.request.headers }), route(site));
  expect(response.status).toBe(200);
  const html = await response.text();
  const segment = html.match(/\/api\/preview\/([^/"<>]+~v3\.[^/"<>]+)\//)?.[1];
  expect(segment).toBeTruthy();
  const file = (name: string) => preview(new Request(root + segment + "/" + name), {
    params: Promise.resolve({ slug: segment!, path: [name] }),
  });
  const status = async () => (await file("style.css")).status;
  // The key has worked once, so a remembered yes would show up in every refusal below.
  expect(await status()).toBe(200);
  return { a, b, site, file, status };
}

for (const audience of ["tenant", "login"] as const) {
  it("delivers the four " + audience + " resources without a cookie", async () => {
    const { file } = await resourceKey(audience);
    for (const name of ["style.css", "app.js", "image.svg", "doc.pdf"] as const) {
      const response = await file(name);
      expect(response.status, name).toBe(200);
      expect(await response.text(), name).toBe(resources[name]);
    }
  });

  it.each(["users", "tenants", "sites"] as const)("checks " + audience + " preview access again after blocking %s", async table => {
    const { b, site, status } = await resourceKey(audience);
    const column = table === "sites" ? "taken_down_at" : "disabled_at";
    const id = { sites: site.id, tenants: site.tenantId, users: b.id }[table];
    const set = (value: number | null) => sql("UPDATE " + table + " SET " + column + "=$1 WHERE id=$2", [value, id]);
    await set(1);
    try {
      expect([404, 410]).toContain(await status());
    } finally {
      await set(null);
    }
    expect(await status()).toBe(200);
  });

  it("rejects a " + audience + " resource after the session is revoked", async () => {
    const { b, status } = await resourceKey(audience);
    const session = (await resolveSession(b.request))!;
    await sql("UPDATE sessions SET revoked_at=1 WHERE id=$1", [session.id]);
    expect(await status()).toBe(404);
    await sql("UPDATE sessions SET revoked_at=NULL WHERE id=$1", [session.id]);
    expect(await status()).toBe(200);
  });
  it("rejects old " + audience + " resources except for an official version and still honors stop", async () => {
    const { site, a, status } = await resourceKey(audience);
    const id = createId("ver");
    await insertVersion({ id, siteId: site.id, entry: "index.html", fileCount: 1, byteSize: 1, source: "upload" });
    await sql("UPDATE sites SET current_version_id=$1 WHERE id=$2", [id, site.id]);
    expect(await status()).toBe(404);
    await sql("UPDATE sites SET official_version_id=$1 WHERE id=$2", [site.currentVersionId, site.id]);
    expect(await status()).toBe(200);
    await a.apply(null, stop);
    expect(await status()).toBe(404);
  });
}
it("rejects an issued tenant key until membership resumes", async () => {
  const { b, site, status } = await resourceKey("tenant");
  await unavailable(site, b, "membership", true);
  expect(await status()).toBe(404);
  await unavailable(site, b, "membership", false);
  expect(await status()).toBe(200);
});

it("a shared collection link never adds the owner's filing to another person's mixed feed", async () => {
  const a = await member(), b = await member();
  const group = await a.folder("Private classification"), visible = await a.publish("Visible"), hidden = await a.publish("Hidden");
  await a.file(visible, group);
  await a.file(hidden, group);
  await a.apply(group, follow(signedIn));
  await a.disable(hidden);
  const token = await a.token(group);
  expect(await sharingCollection(visitor(), token)).toEqual({ state: "login", items: [] });
  expect((await sharingCollection(b.request, token)).items.map(item => item.slug)).toEqual([visible.slug]);
  const page = await readDirectory({ userId: b.id }, { entries: "mixed", scope: "collab", q: "", folder: "all", sort: "updated", page: 0 });
  expect(page.entries).toContainEqual({ kind: "artifact", slug: visible.slug });
  for (const secret of [hidden.slug, group, "Private classification"]) expect(JSON.stringify(page)).not.toContain(secret);
});
