import { expect, it, vi } from "vitest";
import { ensureAnonId } from "@/lib/anon";
import { GET as ownSites } from "@/lib/application/account/inventory";
import { POST as adopt } from "@/lib/application/identity/adopt";
import { GET as publicSites } from "@/lib/application/site-collection";
import { projectStatus, projectStatuses } from "@/lib/artifact-status";
import { describePermissions } from "@/lib/authz";
import { readDirectory } from "@/lib/browse-service";
import * as database from "@/lib/db";
import { rbacQuery } from "@/lib/db";
import { listSitesNeedingContentIndex } from "@/lib/db-content-index";
import { insertFolder, setFolderAssignment } from "@/lib/db-folders";
import { getSiteBySlug, setSiteTakenDown } from "@/lib/db-sites";
import { parseDirectoryQuery, type DirectoryScope } from "@/lib/directory-query";
import { createId } from "@/lib/metadata-model";
import { artifactDirectoryPage, searchTenantUsers } from "@/lib/rbac-store";
import { canReadVersion } from "@/lib/share";
import type { Session, Site } from "@/lib/types";
import { account, publication, request, signIn, workspace } from "./fixtures/administration";
import { putUserSiteRole } from "./site-role";

workspace("directory");

const query = (text = "", scope?: DirectoryScope) => parseDirectoryQuery(new URLSearchParams(text), scope);
const library = (userId: string) => (text = "") => readDirectory({ userId }, query(text));
const slugs = (page: Awaited<ReturnType<typeof readDirectory>>) => page.sites.map(item => item.slug).sort();

it.each(["", "0", "12.5", "100000", "all"])("falls back to twelve items for pageSize=%s", size => {
  expect(query("pageSize=" + size).pageSize).toBe(12);
});

it.each([
  ["page=-4&q=%25_&sort=sql", { page: 0, q: "%_", sort: "updated" }],
  ["page=100001", { page: 100000 }],
  ["sharing=bad", { sharing: "all" }],
  ["tab=collab&sharing=private", { sharing: "all" }],
] as const)("normalizes the filter %s", (input, result) => {
  expect(query(input)).toMatchObject(result);
});

it("the same member appears in both pickers across changes of alphabet", async () => {
  const viewer = await account();
  const person = await account("Iurii Petrov");
  for (const term of ["yura", "Юр"]) {
    const picker = await artifactDirectoryPage(rbacQuery, "init", viewer.id, "", 10, term, true);
    expect(picker.map(row => row.id), term).toContain(person.id);
    const search = await searchTenantUsers(rbacQuery, term, viewer.id, 10);
    expect(search.map(row => row.id), term).toContain(person.id);
  }
});

it("the default feed computes facets and the page in one count query", async () => {
  const { id } = await account();
  const spy = vi.spyOn(database, "rbacQuery");
  await readDirectory({ userId: id }, query("", "feed"));
  const statements = spy.mock.calls.map(([sql]) => sql).filter(sql =>
    /count\(\*\)/i.test(sql) && /from sites s/i.test(sql) && !/with selected/i.test(sql));
  expect(statements).toHaveLength(1);
  expect(statements[0]).toContain("page_ids");
  expect(statements[0]).toContain("LEFT JOIN site_sharing_state");
  expect(spy.mock.calls.map(call => call[2])).not.toContain("directory.facets");
});

it("asks for one artifact and for many with the same statements", async () => {
  const { id, headers } = await signIn(), policy = { extractorVersion: 1, textLimit: 1, artifactLimit: 1 };
  const spy = vi.spyOn(database, "rbacQuery"), ids: string[] = [];
  async function statements(add: number) {
    while (add--) ids.push((await publication({ ownerId: id, tenantId: "init", visibility: "public" })).id);
    spy.mockClear();
    const everyone = await (await publicSites()).json(), own = await (await ownSites(request("/api/v1/me/sites", headers))).json();
    for (const list of [everyone.sites, own.owned]) {
      expect(list.map((site: Site) => site.slug).sort()).toEqual([...ids].sort());
      expect(list.every((site: object) => "access" in site && "status" in site)).toBe(true);
    }
    expect((await listSitesNeedingContentIndex(policy, 10, [])).map(row => row.siteId).sort()).toEqual([...ids].sort());
    expect(await listSitesNeedingContentIndex(policy, 10, ids)).toEqual([]);
    return spy.mock.calls.map(([sql]) => sql).sort();
  }
  expect(await statements(3)).toEqual(await statements(1));
});

it("the public list says about each artifact what a visitor may see of it", async () => {
  const { id: ownerId } = await account();
  await rbacQuery("INSERT INTO tenants(id, name) VALUES('closed','Closed')");
  const states = {
    plain: "", official: "official_version_id=$1", draft: "draft=TRUE", "official draft": "draft=TRUE, official_version_id=$1",
    retired: "lifecycle_state='retired', lifecycle_reason='Old'", unlisted: "visibility='unlisted'", private: "visibility='private'",
    "taken down": "taken_down_at=1, official_version_id=$1", deleted: "deleted_at=1", "closed workspace": "tenant_id='closed', official_version_id=$1", paused: "",
  };
  const found = new Map<string, Site & { version: string }>();
  for (const [state, change] of Object.entries(states)) {
    const site = await publication({ ownerId, tenantId: "init", visibility: "public" }), later = createId("version");
    await rbacQuery("INSERT INTO versions(id,site_id,source,entry,file_count,byte_size,created_at) VALUES($1,$2,'upload','index.html',1,1,2)", [later, site.id]);
    await rbacQuery("UPDATE sites SET current_version_id=$1 WHERE id=$2", [later, site.id]);
    if (change) await rbacQuery(`UPDATE sites SET ${change} WHERE id=${change.includes("$1") ? "$2" : "$1"}`, change.includes("$1") ? [site.version, site.id] : [site.id]);
    found.set(state, { ...(await getSiteBySlug(site.slug) ?? site) as Site, version: site.version });
  }
  await rbacQuery("UPDATE tenants SET disabled_at=1 WHERE id='closed'");
  const paused = found.get("paused")!;
  await rbacQuery(`INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,updated_at) VALUES($1,$2,'public',0,'folder',1)
    ON CONFLICT(site_id) DO UPDATE SET source='folder', source_id=NULL`, [paused.id, ownerId]);

  const listed = await projectStatuses(undefined, [...found.values()].map(site => site.slug), true);
  const stateOf = new Map([...found].map(([state, site]) => [site.slug, state]));
  expect([...listed.keys()].map(slug => stateOf.get(slug)).sort()).toEqual(["draft", "official", "official draft", "plain", "retired"]);
  for (const [slug, status] of listed) {
    const site = found.get(stateOf.get(slug)!)!;
    const { lifecycle: { reason: _, ...lifecycle }, ...alone } = await projectStatus(request("/"), site, null, undefined, false);
    expect(status, stateOf.get(slug)).toEqual({ ...alone, lifecycle });
  }
  expect(listed.get(found.get("official")!.slug)).toMatchObject({ official: { versionId: found.get("official")!.version, number: 1 }, recommended: { basis: "official" } });
  expect(listed.get(found.get("plain")!.slug)).toMatchObject({ official: null, recommended: { versionId: found.get("plain")!.currentVersionId, basis: "latest" } });
});

it("claims exactly the artifacts it was given", async () => {
  const { id, headers } = await signIn(), browser = ensureAnonId(request("/")), anonOwnerId = browser.anonId!;
  const [one, two, three] = [await publication({ anonOwnerId }), await publication({ anonOwnerId }), await publication({ anonOwnerId })];
  const claim = async (siteIds: string[]) => (await adopt(request("/api/v1/me/adopt",
    { ...headers, cookie: `${headers.cookie}; ${browser.cookie!.split(";")[0]}` }, "POST", { accountId: id, tenantId: "init", siteIds }))).json();
  expect(await claim([one.id, `x","${two.id}`, "{}"])).toEqual({ adopted: 1, slugs: [one.slug] });
  expect(await claim([one.id, two.id, two.id])).toEqual({ adopted: 1, slugs: [two.slug] });
  expect((await getSiteBySlug(three.slug))?.ownerId).toBeNull();
});

it("the feed prepares the pinned list only for someone with pins", async () => {
  const { id } = await account();
  const spy = vi.spyOn(database, "rbacQuery");
  const labels = async () => {
    spy.mockClear();
    const { scopeCounts } = await readDirectory({ userId: id }, query("", "feed"), { countOnlyReadablePins: true });
    return { pinned: scopeCounts?.pinned, prepared: spy.mock.calls.some(call => call[2] === "directory.pins") };
  };
  expect(await labels()).toEqual({ pinned: 0, prepared: false });
  const site = await publication({ ownerId: id, tenantId: "init" });
  await rbacQuery("INSERT INTO user_site_pins(user_id,site_id,pinned_at) VALUES($1,$2,1)", [id, site.id]);
  expect(await labels()).toEqual({ pinned: 1, prepared: true });
});

async function fileTogether(userId: string, ...sites: string[]) {
  const id = createId("folder");
  await insertFolder({ userId, id, name: "Expedition", createdAt: 1 }, 20);
  for (const site of sites) await setFolderAssignment(userId, site, id);
  return id;
}

async function collection(privateOnly = true) {
  const { id: ownerId } = await account();
  const ids: string[] = [];
  const prefix = createId("atlas");
  for (let n = 0; n < (privateOnly ? 15 : 16); n++) {
    const title = prefix + " " + String(n).padStart(2, "0");
    const { id } = await publication({ ownerId, title, visibility: !privateOnly && n < 13 ? "unlisted" : "private" });
    ids.push(id);
  }
  return { ownerId, ids, prefix, list: library(ownerId) };
}

type Library = Awaited<ReturnType<typeof collection>>;

async function browseByTitle({ list, prefix, ids }: Library) {
  const first = await list("sort=title");
  expect(first.total).toBe(15);
  expect(first.sites).toHaveLength(12);
  expect(first.permissions[first.sites[0].slug].canDelete).toBe(true);
  expect(JSON.stringify(first)).not.toContain("fixture-edit");
  const last = await list("sort=title&page=1");
  expect(last.sites).toHaveLength(3);
  expect(last.sites[0].title).toBe(prefix + " 12");
  const wide = await list("sort=title&page=1&pageSize=24");
  expect(wide.query).toMatchObject({ page: 0, pageSize: 24 });
  expect(wide.total).toBe(15);
  expect(wide.sites.map(site => site.slug)).toEqual(ids);
  expect((await list("q=%25")).total).toBe(0);
  expect((await readDirectory({}, query("q=" + prefix, "public"))).total).toBe(0);
  return (await getSiteBySlug(first.sites[0].slug))!;
}

it("public search cannot discover private titles even with the exact prefix", async () => {
  const { prefix } = await collection();
  expect((await readDirectory({}, query("q=" + prefix, "public"))).total).toBe(0);
});

async function checkFolderFallback({ list, prefix }: Library, folder: string) {
  const filter = "folder=" + folder;
  expect(await list(filter)).toMatchObject({ total: 15, query: { folder: "all" } });
  const page = await list(filter + "&sort=title&page=1");
  expect(page.query.page).toBe(1);
  expect(page.sites).toHaveLength(3);
  expect(page.sites[0].title).toBe(prefix + " 12");
  expect((await list(filter + "&page=100")).query.page).toBe(1);
}

it.each(["abc", ""])("an unknown folder '%s' keeps valid pages and clamps page 100", async folder => {
  const shelf = await collection();
  await fileTogether(shelf.ownerId, shelf.ids[0]);
  await checkFolderFallback(shelf, folder);
});

it("browsing, filing and changing roles update the same library until membership ends", async () => {
  const shelf = await collection();
  const { ownerId, list, prefix } = shelf;
  const site = await browseByTitle(shelf);
  const folder = await fileTogether(ownerId, site.id);
  const filed = await list("folder=" + folder);
  expect(filed.total).toBe(1);
  await checkFolderFallback(shelf, "abc");
  await checkFolderFallback(shelf, "");
  expect(filed.counts).toMatchObject({ all: 15, unfiled: 14 });
  expect(filed.folders.assign[site.slug]).toBe(folder);

  const { id: userId } = await account();
  const session = { userId } as Session;
  const grant = (role: string | null) => putUserSiteRole(rbacQuery, site.id, userId, role, ownerId);
  await checkRoleChanges(site, session, grant, query("tab=collab&q=" + prefix));
  await rbacQuery("DELETE FROM tenant_members WHERE user_id=$1", [ownerId]);
  expect((await list()).total).toBe(0);
});

async function collaboration(role: string | null) {
  const author = await account();
  const reader = await signIn();
  const title = createId("fieldwork");
  const { slug } = await publication({ ownerId: author.id, title });
  const site = (await getSiteBySlug(slug))!;
  const grant = (value: string | null) => putUserSiteRole(rbacQuery, site.id, reader.id, value, author.id);
  if (role) await grant(role);
  const search = query("tab=collab&q=" + title);
  return { reader, site, search, grant };
}

it.each(["viewer", "commenter", "editor", "admin"])("the card and the item agree for a direct %s", async role => {
  const { site, reader, search } = await collaboration(role);
  const page = await readDirectory({ userId: reader.id, session: reader.session }, search);
  expect(slugs(page)).toEqual([site.slug]);
  expect(page.permissions[site.slug]).toEqual(await describePermissions(request("/"), site, reader.session));
});

it.each(["canDelete", "canEditContent"] as const)("a read-scoped session loses %s even as site admin", async right => {
  const { reader, site, search } = await collaboration("admin");
  const full = await readDirectory({ userId: reader.id, session: reader.session }, search);
  expect(full.permissions[site.slug]).toMatchObject({ canDelete: false, canEditContent: true });
  const result = await readDirectory({ userId: reader.id, session: { ...reader.session, scopes: ["read"] } }, search);
  expect(result.permissions[site.slug][right]).toBe(false);
});

it("revocation clears the result after successive role changes", async () => {
  const { reader, site, grant, search } = await collaboration(null);
  await checkRoleChanges(site, reader.session, grant, search);
});

async function checkRoleChanges(
  site: Site, session: Session,
  grant: (role: string | null) => Promise<void>, search: ReturnType<typeof query>,
) {
  const { userId } = session;
  for (const role of ["viewer", "commenter", "editor", "admin"]) {
    await grant(role);
    const page = await readDirectory({ userId, session }, search);
    expect(slugs(page), role).toEqual([site.slug]);
    expect(page.permissions[site.slug], role).toEqual(await describePermissions(new Request("http://directory/"), site, session));
  }
  const view = await readDirectory({ userId, session: { ...session, scopes: ["read"] } }, search);
  expect(view.permissions[site.slug]).toMatchObject({ canDelete: false, canEditContent: false });
  await grant(null);
  expect((await readDirectory({ userId }, search)).total).toBe(0);
}

function mainLink(id: string, owner: string, audience: string) {
  return rbacQuery(
    "INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,updated_at) VALUES($1,$2,$3,1,'manual',1)",
    [id, owner, audience]);
}

async function teamShelf() {
  const owner = await account(), reader = await account();
  const team = createId("team");
  await rbacQuery("INSERT INTO tenants(id,name) VALUES($1,'Mapping')", [team]);
  for (const { id } of [reader, owner]) {
    await rbacQuery("INSERT INTO tenant_members(tenant_id,user_id) VALUES($1,$2)", [team, id]);
  }
  async function add(audience: string, ownerId = owner.id) {
    const { id } = await publication({ ownerId, tenantId: team, title: audience });
    await mainLink(id, ownerId, audience);
    return id;
  }
  const member = await add("tenant"), signedIn = await add("login"), direct = await add("private");
  const mine = await add("login", reader.id);
  await putUserSiteRole(rbacQuery, direct, reader.id, "editor", owner.id);
  await putUserSiteRole(rbacQuery, signedIn, reader.id, "viewer", owner.id);
  await rbacQuery("INSERT INTO user_site_pins(user_id,site_id,pinned_at) VALUES($1,$2,1)", [reader.id, member]);
  const excluded = {
    detached: await add("tenant"), unavailable: await add("login"), anyone: await add("anyone"), public: await add("public"),
  };
  await rbacQuery("UPDATE site_sharing_state SET source='all' WHERE site_id=$1", [excluded.detached]);
  await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE id=$1", [excluded.unavailable]);
  const read = (scope: string) => readDirectory({ userId: reader.id }, query("scope=" + scope), {
    scheduleThumbnailBackfill: false, includeFeedRelationships: true, countOnlyReadablePins: true,
  });
  const leave = () => rbacQuery("DELETE FROM tenant_members WHERE tenant_id=$1 AND user_id=$2", [team, reader.id]);
  return { member, signedIn, direct, mine, read, excluded, leave, reader };
}

it("the feed, shared tab and readable pins count each relationship once", async () => {
  const { read, member, signedIn, direct, mine, leave, reader } = await teamShelf();
  const page = await read("collab");
  expect(slugs(page)).toEqual([member, signedIn, direct].sort());
  expect(page.scopeCounts).toMatchObject({ all: 4, shared: 3, owned: 1, pinned: 1 });
  expect(page.feedRelationships?.[member]).toBe("shared");
  expect(page.sites.find(item => item.slug === member)?.access).toBe("team");
  expect(page.sites.find(item => item.slug === signedIn)?.access).toBe("signed_in");
  expect(page.permissions[member]).toMatchObject({ canEditContent: true, canRename: false, canManageSharing: false });
  expect(page.permissions[direct].canEditContent).toBe(true);
  expect(slugs(await read("feed"))).toEqual([member, signedIn, direct, mine].sort());
  expect((await read("pinned")).sites.map(site => site.slug)).toEqual([member]);
  await leave();
  expect((await read("collab")).sites.map(site => site.slug)).toEqual([signedIn]);
  await rbacQuery("UPDATE users SET guest_since=1 WHERE id=$1", [reader.id]);
  expect((await read("collab")).total).toBe(0);
});

it.each(["detached", "unavailable", "anyone", "public"] as const)("the shared tab omits links marked %s", async kind => {
  const { read, excluded } = await teamShelf();
  expect(slugs(await read("collab"))).not.toContain(excluded[kind]);
});

it("only signed-in sharing survives leaving the organisation", async () => {
  const { read, leave, signedIn } = await teamShelf();
  await leave();
  expect(slugs(await read("collab"))).toEqual([signedIn]);
});

it("guest status also removes the signed-in result", async () => {
  const { read, reader, leave } = await teamShelf();
  await leave();
  await rbacQuery("UPDATE users SET guest_since=1 WHERE id=$1", [reader.id]);
  expect((await read("collab")).total).toBe(0);
});

async function share(site: string, policy: "public" | "people") {
  const id = createId("link");
  await rbacQuery(
    "INSERT INTO site_shares(id,site_id,token_hash,policy,created_at,mode) VALUES($1,$2,$3,$4,$5,'view')",
    [id, site, createId("digest"), policy, Date.now()]);
  return id;
}

async function checkDirectSharing({ list, ids, ownerId }: Library) {
  expect((await list("sharing=shared")).total).toBe(13);
  expect((await list("sharing=shared&page=1")).sites).toHaveLength(1);
  expect(slugs(await list("sharing=private"))).toEqual(ids.slice(13).sort());
  const reader = await account();
  await putUserSiteRole(rbacQuery, ids[13], reader.id, "viewer", ownerId);
  expect((await list("sharing=shared")).total).toBe(14);
  await putUserSiteRole(rbacQuery, ids[13], reader.id, null, ownerId);
}

it("the shared count drops after the direct grant is removed", async () => {
  const shelf = await collection(false);
  await checkDirectSharing(shelf);
  expect((await shelf.list("sharing=shared")).total).toBe(13);
});

it.each(["expired", "revoked"])("the shared count drops when a public link is %s", async state => {
  const { list, ids } = await collection(false);
  const link = await share(ids[14], "public");
  expect((await list("sharing=shared")).total).toBe(14);
  if (state === "expired") await rbacQuery("UPDATE site_shares SET expires_at=1 WHERE id=$1", [link]);
  else await rbacQuery("UPDATE site_shares SET expires_at=NULL, revoked_at=1 WHERE id=$1", [link]);
  expect((await list("sharing=shared")).total).toBe(13);
});

it("folder totals and sharing facets follow a two-item search and an exact title", async () => {
  const shelf = await collection(false);
  await checkDirectSharing(shelf);
  const { ownerId, ids, prefix, list } = shelf;
  const link = await share(ids[14], "public");
  const total = async () => (await list("sharing=shared")).total;
  expect(await total()).toBe(14);
  await rbacQuery("UPDATE site_shares SET expires_at=1 WHERE id=$1", [link]);
  expect(await total()).toBe(13);
  await rbacQuery("UPDATE site_shares SET expires_at=NULL, revoked_at=1 WHERE id=$1", [link]);
  expect(await total()).toBe(13);
  const folder = await fileTogether(ownerId, ids[0], ids[15]);
  const page = await list("sharing=private&folder=" + folder + "&q=" + prefix);
  expect(page.total).toBe(1);
  expect(page.counts.byId[folder]).toBe(1);
  expect(page.sharingCounts).toEqual({ all: 2, private: 1, shared: 1 });
  expect(page.sites[0].sharingStatus).toMatchObject({ shared: false });
  expect((await list("sharing=shared&q=" + prefix + "%2000")).sharingCounts).toEqual({ all: 1, private: 0, shared: 1 });
  expect(query("sharing=bad").sharing).toBe("all");
  expect(query("tab=collab&sharing=private").sharing).toBe("all");
});

async function detachedItem() {
  const { id: owner } = await account();
  const { id } = await publication({ ownerId: owner });
  const status = async () => (await library(owner)()).sites[0].sharingStatus;
  await mainLink(id, owner, "tenant");
  expect(await status()).toMatchObject({ shared: true, audience: "tenant" });
  await rbacQuery("UPDATE site_sharing_state SET source='all', source_id=NULL WHERE site_id=$1", [id]);
  await rbacQuery("UPDATE sites SET visibility='unlisted' WHERE id=$1", [id]);
  return { id, status };
}

it("a missing inherited policy overrides the unlisted flag", async () => {
  expect(await (await detachedItem()).status()).toMatchObject({ shared: false, audience: "private" });
});

it("a people link without invitations leaves the item private", async () => {
  const { id, status } = await detachedItem();
  await share(id, "people");
  expect(await status()).toMatchObject({ shared: false });
});

it.each(["takedown", "revocation"])("an invited link stops counting after %s", async cause => {
  const { id, status } = await detachedItem();
  expect(await status()).toMatchObject({ shared: false, audience: "private" });
  const link = await share(id, "people");
  expect(await status()).toMatchObject({ shared: false });
  await rbacQuery("INSERT INTO share_grants(share_id,email,granted_at) VALUES($1,'visitor@example.org',1)", [link]);
  expect(await status()).toMatchObject({ shared: true, links: true });
  if (cause === "revocation") await rbacQuery("UPDATE site_shares SET revoked_at=1 WHERE id=$1", [link]);
  else await rbacQuery("UPDATE sites SET taken_down_at=1 WHERE id=$1", [id]);
  expect(await status()).toMatchObject({ shared: false });
  if (cause === "takedown") {
    await rbacQuery("UPDATE sites SET taken_down_at=NULL WHERE id=$1", [id]);
    expect(await status()).toMatchObject({ shared: true });
    await rbacQuery("UPDATE site_shares SET revoked_at=1 WHERE id=$1", [link]);
    expect(await status()).toMatchObject({ shared: false });
  }
});

it("a taken-down item stays shared until its last direct viewer loses access", async () => {
  const { reader, site, grant } = await collaboration("viewer");
  await setSiteTakenDown(site.id, Date.now(), "Awaiting review");
  const unavailable = (await getSiteBySlug(site.slug))!;
  expect(await canReadVersion(request("/"), unavailable, site.currentVersionId, reader.session)).toBe(true);
  const list = library(site.ownerId!);
  expect((await list("sharing=shared")).sites[0]?.sharingStatus).toMatchObject({
    audience: "private", shared: true, members: true, links: false,
  });
  expect((await list("sharing=private")).total).toBe(0);
  await grant(null);
  expect((await list("sharing=shared")).total).toBe(0);
  expect((await list("sharing=private")).total).toBe(1);
});

it.each(["canEditContent", "canDelete"] as const)("a site admin's first read-only listing denies %s", async right => {
  const { site, reader, search } = await collaboration("admin");
  const session = { ...reader.session, scopes: ["read"] };
  const first = await readDirectory({ userId: reader.id, session }, search);
  expect(first.sites.map(item => item.slug)).toEqual([site.slug]);
  expect(first.permissions[site.slug][right]).toBe(false);
});

it("asks the same statements later, so the database reuses them", async () => {
  const viewer = await account(), asked = vi.spyOn(database, "rbacQuery");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const visits = [];
    for (const now of [1_000_000, 2_000_000]) {
      vi.setSystemTime(now);
      asked.mockClear();
      for (const filters of ["", "tab=owned&sharing=shared"]) await library(viewer.id)(filters);
      visits.push(asked.mock.calls.map(([sql]) => sql));
    }
    expect(visits[0].join()).toContain(database.clockSql());
    expect(visits[1]).toEqual(visits[0]);
  } finally { vi.useRealTimers(); asked.mockRestore(); }

  const [clock] = await rbacQuery(`SELECT ${database.clockSql()} AS now`);
  expect(Math.abs(Number(clock.now) - Date.now())).toBeLessThan(2000);
});

it("a person always finds their own drafts and retired artifacts, a colleague does not", async () => {
  const [owner, reader] = [await account(), await account()];
  for (const [title, change] of [["Report", "draft=FALSE"], ["Report draft", "draft=TRUE"], ["Report retired", "lifecycle_state='retired'"]]) {
    const site = await publication({ ownerId: owner.id, title });
    await rbacQuery(`UPDATE sites SET ${change} WHERE id=$1`, [site.id]);
    await putUserSiteRole(rbacQuery, site.id, reader.id, "viewer", owner.id);
  }
  const titles = async (userId: string, search: string) =>
    (await readDirectory({ userId }, parseDirectoryQuery(new URLSearchParams(search)))).sites.map(site => site.title).sort();
  for (const search of ["", "scope=owned", "q=report", "scope=owned&q=report"])
    expect(await titles(owner.id, search), search).toEqual(["Report", "Report draft", "Report retired"]);
  expect(await titles(reader.id, "scope=collab")).toEqual(["Report"]);
});
