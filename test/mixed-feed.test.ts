import { create as save } from "@/lib/application/template-library";
import { createSite } from "@/lib/sites";
import { putTenantAdmin } from "@/lib/role-bindings";
import { getSiteBySlug } from "@/lib/db-sites";
import { expect, it, vi } from "vitest";
import type { FeedPage } from "@reslope/contracts/directory";
import { rbacQuery } from "@/lib/db";
import { insertFolder, setFolderAssignment, setFolderTags } from "@/lib/db-folders";
import { createId } from "@/lib/metadata-model";
import { readFeed } from "../apps/api/src/directory";
import { account, publication, request, signIn, workspace, type Credentials } from "./fixtures/administration";
import { putUserSiteRole } from "./site-role";

workspace("directory");

const feed = (headers: Credentials, params = "") => readFeed(request("/api/v1/feed?" + params, headers));
async function mixed(headers: Credentials, params = ""): Promise<FeedPage> {
  const response = await feed(headers, "entries=mixed&" + params);
  expect(response.status).toBe(200);
  return response.json();
}

async function folder(userId: string, name: string, ...ids: string[]) {
  const id = createId("folder");
  await insertFolder({ id, userId, name, createdAt: 1 }, 50);
  for (const site of ids) await setFolderAssignment(userId, site, id);
  return id;
}

it("keeps the original feed bytes without entries", async () => {
  const name = createId("user"), { headers, id } = await signIn(name);
  const body = await (await feed(headers)).text();
  expect(body).toBe(`{"viewer":{"userId":"${id}","displayName":"${name}","guest":false},"sites":[],"total":0,"query":{"page":0,"pageSize":12,"q":"","sort":"updated","scope":"feed","kind":"all","sharing":"all","folder":"all","tags":[]},"counts":{"all":0,"unfiled":0,"byId":{}},"folders":{"folders":[],"assign":{}},"permissions":{},"kindCounts":{"document":0,"single":0,"folder":0},"sharingCounts":{"all":0,"shared":0,"private":0},"scopeCounts":{"all":0,"owned":0,"shared":0,"pinned":0},"pinnedSites":[],"tagCounts":[],"tagGroups":[{"name":"project","label":"Project"},{"name":"type","label":"Type"}]}`);
});

it.each(["updated", "title"])("groups before paging, breaking ties across all pages sorted by %s", async sort => {
  const { id: ownerId, headers } = await signIn();
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push((await publication({ ownerId })).id);
  const first = await folder(ownerId, "Field guide", ...ids.slice(0, 5));
  const second = await folder(ownerId, "Field guide", ids[5]);
  await rbacQuery("UPDATE sites SET updated_at=10 WHERE owner_id=$1", [ownerId]);
  await rbacQuery("UPDATE sites SET updated_at=11 WHERE id=$1", [ids[1]]);
  const pages: FeedPage[] = [];
  let cursor = "";
  do {
    const page = await mixed(headers, "sort=" + sort + cursor);
    expect(page.total).toBe(26);
    expect(page.entries).toHaveLength(pages.length === 2 ? 2 : 12);
    expect(page.entries).toEqual((await mixed(headers, "sort=" + sort + "&page=" + pages.length)).entries);
    pages.push(page);
    cursor = page.nextCursor ? "&cursor=" + page.nextCursor : "";
  } while (cursor && pages.length < 4);
  expect(pages).toHaveLength(3);
  expect(pages.at(-1)?.nextCursor).toBeNull();
  const entries = pages.flatMap(page => page.entries!);
  const collections = entries.filter(entry => entry.kind === "collection");
  expect(collections.map(item => item.id).sort()).toEqual([first, second].sort());
  expect(pages.flatMap(page => page.sites.map(site => site.slug)).sort()).toEqual(ids.slice(6).sort());
  const stack = collections.find(entry => entry.id === first)!;
  if (sort === "updated") expect(entries[0]).toBe(stack);
  expect(stack).toMatchObject({ name: "Field guide", updatedAt: 11, count: 5 });
  expect(stack.previews.map(site => site.slug)).toEqual([ids[1], ...[ids[0], ...ids.slice(2, 5)].sort().slice(0, 2)]);
  expect((await mixed(headers, "folder=" + first)).entries).toHaveLength(5);
  expect((await feed(headers, "entries=mixed&cursor=broken")).status).toBe(400);
});

it.each(["mixed", "search"])("can follow a %s title cursor even when titles exceed the cursor limit", async mode => {
  const { id: ownerId, headers } = await signIn();
  const prefix = "Orchard " + "é".repeat(3500);
  const slugs: string[] = [];
  for (let i = 0; i < 13; i++) slugs.push((await publication({ ownerId, title: prefix })).slug);
  // Text past the common prefix would order the page in reverse.
  for (const [index, slug] of slugs.sort().entries()) {
    await rbacQuery("UPDATE sites SET title=$1 WHERE slug=$2", [prefix + String.fromCharCode(90 - index), slug]);
  }
  const page = (params: string) => mode === "mixed" ? mixed(headers, params) : search(headers, "Orchard", params);
  const first = await page("sort=title");
  expect(first.nextCursor).toBeTruthy();
  const last = await page("sort=title&cursor=" + first.nextCursor);
  expect([...first.sites, ...last.sites].map(site => site.slug)).toEqual(slugs);
  expect(last.nextCursor).toBeNull();
});

it("lists a collection at most once per response as its newest member loses access", async () => {
  const { id: ownerId } = await account(), reader = await signIn();
  const shared = await publication({ ownerId }), mine = await publication({ ownerId: reader.id });
  await putUserSiteRole(rbacQuery, shared.id, reader.id, "viewer", ownerId);
  const id = await folder(reader.id, "Reports", shared.id, mine.id);
  await rbacQuery("UPDATE sites SET updated_at=1 WHERE id=$1", [mine.id]);
  for (let i = 0; i < 15; i++) await publication({ ownerId: reader.id });
  await rbacQuery("UPDATE sites SET updated_at=$1 WHERE id=$2", [Date.now() + 1000, shared.id]);
  const first = await mixed(reader.headers);
  expect(first.entries!.filter(entry => entry.kind === "collection")).toMatchObject([{ id, count: 2 }]);
  await putUserSiteRole(rbacQuery, shared.id, reader.id, null, ownerId);
  const next = await mixed(reader.headers, "cursor=" + first.nextCursor);
  expect(next.entries!.filter(entry => entry.kind === "collection")).toMatchObject([{ id, count: 1, previews: [{ slug: mine.slug }] }]);
  expect(JSON.stringify(next)).not.toContain(shared.slug);
});

it.each(["viewer", "commenter", "editor", "admin"])("only counts and pictures what a %s can still open", async role => {
  const { id: ownerId } = await account(), reader = await signIn();
  const shared = await publication({ ownerId }), hidden = await publication({ ownerId });
  const mine = await publication({ ownerId: reader.id });
  await folder(ownerId, "Other person's folder", shared.id, hidden.id);
  await putUserSiteRole(rbacQuery, shared.id, reader.id, role, ownerId);
  await putUserSiteRole(rbacQuery, hidden.id, reader.id, role, ownerId);
  const id = await folder(reader.id, "Reports", shared.id, hidden.id, mine.id);
  await putUserSiteRole(rbacQuery, hidden.id, reader.id, null, ownerId);
  const page = await mixed(reader.headers, "scope=collab&controls=cards");
  expect(page).toMatchObject({ total: 1, sites: [], entries: [{ kind: "collection", id, count: 1, previews: [{ slug: shared.slug }] }] });
  for (const secret of [hidden.slug, "Other person's folder"]) expect(JSON.stringify(page)).not.toContain(secret);
  expect((await mixed(reader.headers, "scope=owned")).entries).toMatchObject([{ count: 1, previews: [{ slug: mine.slug }] }]);
  expect((await mixed(reader.headers)).entries).toMatchObject([{ count: 2 }]);
  await putUserSiteRole(rbacQuery, shared.id, reader.id, null, ownerId);
  expect(await mixed(reader.headers, "scope=collab")).toMatchObject({ entries: [], total: 0, nextCursor: null });
});

it("keeps personal folders out of public discovery and requires a session", async () => {
  const { id: ownerId, headers } = await signIn();
  const site = await publication({ ownerId, visibility: "public" });
  await folder(ownerId, "Personal", site.id);
  const page = await mixed(headers, "scope=public");
  expect(page.entries).toEqual([{ kind: "artifact", slug: site.slug }]);
  expect(JSON.stringify(page)).not.toContain("Personal");
  expect((await feed({}, "entries=mixed")).status).toBe(401);
});

it("applies tags before picking the pictures and counts of each collection", async () => {
  const { id: ownerId, headers } = await signIn();
  const first = await publication({ ownerId }), second = await publication({ ownerId });
  await folder(ownerId, "Tagged", first.id, second.id);
  await rbacQuery("INSERT INTO site_tags(site_id,tag,added_at) VALUES($1,'report',1)", [first.id]);
  expect(await mixed(headers, "tag=report")).toMatchObject({
    total: 1, entries: [{ kind: "collection", count: 1, previews: [{ slug: first.slug }] }],
  });
  expect(await mixed(headers, "tag=unrelated")).toMatchObject({ total: 0, entries: [] });
  await folder(ownerId, "Empty");
  expect(await collections(headers, "tag=report")).toMatchObject({
    total: 1, entries: [{ kind: "collection", count: 1, previews: [{ slug: first.slug }] }],
  });
  expect(await collections(headers, "tag=unrelated")).toMatchObject({ total: 0, entries: [] });
});

const search = async (headers: Credentials, text: string, params = ""): Promise<FeedPage> => {
  const response = await feed(headers, "entries=search&q=" + encodeURIComponent(text) + "&" + params);
  expect(response.status).toBe(200);
  return response.json();
};

it("orders and counts all three kinds once, even when a preview also matches by title", async () => {
  const { id: ownerId, headers } = await signIn();
  const title = "Orchard", match = await publication({ ownerId, title: "Orchard A" });
  const other = await publication({ ownerId, title: "Another report" });
  const group = await folder(ownerId, "Orchard B", match.id, other.id);
  await folder(ownerId, "Orchard D");
  for (let i = 0; i < 11; i++) await publication({ ownerId, title: "Orchard E" });
  const template = await saveTemplate({ id: ownerId, headers }, "Orchard C");
  const first = await search(headers, title, "sort=title&controls=cards");
  expect(first.total).toBe(15);
  expect(first.entries).toHaveLength(12);
  expect(first.entries!.slice(0, 4)).toMatchObject([
    { kind: "artifact", slug: match.slug },
    { kind: "collection", id: group, count: 2 },
    { kind: "template", workspaceId: "init", template: { id: template.id, title: "Orchard C" } },
    { kind: "collection", name: "Orchard D", count: 0, previews: [] },
  ]);
  expect(first.sites).toHaveLength(9);
  expect(first.cards?.[match.slug]).toBeDefined();
  const next = await search(headers, title, "sort=title&cursor=" + first.nextCursor);
  expect(next).toMatchObject({ total: 15, nextCursor: null });
  expect(next.entries).toHaveLength(3);
  expect(new Set([...first.sites, ...next.sites].map(item => item.slug)).size).toBe(12);
  expect(await search(headers, title, "folder=" + group)).toMatchObject({ total: 1, entries: [{ kind: "artifact", slug: match.slug }] });
  expect(await search(headers, title, "tag=unrelated")).toMatchObject({ total: 0, entries: [] });
  expect((await feed(headers, "entries=search")).status).toBe(400);
});

async function saveTemplate({ id, headers }: { id: string; headers: Credentials }, title: string, scope = "personal") {
  const { site: source } = await createSite({ mode: "paste", html: "<h1>Example</h1>", title: "Source" }, { ownerId: id });
  const response = await save(request("/api/v1/templates", headers, "POST", {
    title, scope, slug: source.slug, versionId: source.currentVersionId, confirmFiles: true, requestId: createId("save"),
  }));
  expect(response.status).toBe(200);
  return response.json();
}

it("searches more than eight templates and never counts a lost workspace grant", async () => {
  const owner = await signIn(), reader = await signIn();
  await putTenantAdmin(rbacQuery, "init", owner.id, true, null);
  const name = "Silviculture";
  for (let i = 0; i < 12; i++) await saveTemplate(owner, name + " " + i);
  const shared = await saveTemplate(owner, name + " Shared", "workspace");
  const first = await search(owner.headers, name);
  const second = await search(owner.headers, name, "cursor=" + first.nextCursor);
  const ids = [...first.entries!, ...second.entries!].flatMap(entry => entry.kind === "template" ? [entry.template.id] : []);
  expect(new Set(ids).size).toBe(13);
  expect(ids).toHaveLength(13);
  const forReader = async () => (await search(reader.headers, name)).entries!.filter(entry => entry.kind === "template");
  expect(await forReader()).toMatchObject([{ template: { id: shared.id, canManage: false } }]);
  expect((await search({ ...reader.headers, "x-artifact-tenant": "unrelated" }, name)).entries!.some(entry => entry.kind === "template")).toBe(false);
  const snapshot = await getSiteBySlug(shared.sourceSlug);
  await rbacQuery("DELETE FROM role_bindings WHERE resource_site_id=$1", [snapshot!.id]);
  expect(await forReader()).toEqual([]);
  expect(JSON.stringify(await search(reader.headers, name))).not.toContain(shared.id);
});

it("matches template tasks, but never includes templates outside library search", async () => {
  const { headers } = await signIn();
  const text = "track sales opportunities";
  expect((await search(headers, text)).entries).toContainEqual(expect.objectContaining({
    kind: "template", template: expect.objectContaining({ id: "builtin-crm" }),
  }));
  expect(await search(headers, text, "scope=public")).toMatchObject({ total: 0, entries: [] });
  expect((await feed({}, "entries=search&q=crm")).status).toBe(401);
});

it("uses literal substrings in collection and artifact names", async () => {
  const { id: ownerId, headers } = await signIn();
  await folder(ownerId, "Arrived 10%_today");
  await folder(ownerId, "Another collection");
  await publication({ ownerId, title: "Count %_" });
  expect(await search(headers, "%_")).toMatchObject({ total: 2 });
  expect(await search(headers, "unfindable")).toMatchObject({ total: 0, entries: [], nextCursor: null });
});

it("uses the same collection count, time and pictures in the library and search", async () => {
  const { id: ownerId } = await account(), reader = await signIn();
  const shared = await publication({ ownerId, title: "Visible" });
  const retired = await publication({ ownerId, title: "Orchard archive" });
  const draft = await publication({ ownerId, title: "Draft" });
  for (const site of [shared, retired, draft]) await putUserSiteRole(rbacQuery, site.id, reader.id, "viewer", ownerId);
  await folder(reader.id, "Orchard", shared.id, retired.id, draft.id);
  await rbacQuery("UPDATE sites SET lifecycle_state='retired', updated_at=$1 WHERE id=$2", [Date.now() + 1000, retired.id]);
  await rbacQuery("UPDATE sites SET draft=TRUE WHERE id=$1", [draft.id]);
  for (const params of ["", "include_retired=1", "include_drafts=1", "include_retired=1&include_drafts=1"]) {
    const library = await mixed(reader.headers, params);
    const found = await search(reader.headers, "Orchard", params);
    expect(found.entries?.filter(entry => entry.kind === "collection")).toEqual(library.entries);
    // A direct title match still finds the retired artifact.
    expect(found.entries).toContainEqual({ kind: "artifact", slug: retired.slug });
  }
});

async function collections(headers: Credentials, params = ""): Promise<FeedPage> {
  const response = await feed(headers, "entries=collections&" + params);
  expect(response.status).toBe(200);
  return response.json();
}

it.each(["updated", "title"])("pages only collections by %s, including empty ones and covers beyond the artifact page", async sort => {
  const { id: ownerId, headers } = await signIn();
  const ids = [];
  const members = [];
  for (let i = 0; i < 5; i++) {
    const site = await publication({ ownerId });
    members.push(site);
    await rbacQuery("UPDATE sites SET updated_at=$1 WHERE id=$2", [i + 2, site.id]);
  }
  const full = await folder(ownerId, "A", ...members.map(site => site.id));
  for (let i = 0; i < 13; i++) ids.push(await folder(ownerId, "Empty"));
  for (let i = 0; i < 13; i++) await publication({ ownerId });
  const first = await collections(headers, "sort=" + sort);
  expect(first).toMatchObject({ query: { entries: "collections" }, total: 14, sites: [] });
  expect(first.entries).toHaveLength(12);
  expect(first.entries![0]).toMatchObject({
    kind: "collection", id: full, name: "A", count: 5, updatedAt: 6,
    previews: members.slice(-3).reverse().map(({ slug }) => ({ slug })),
  });
  expect(first.nextCursor).toBeTruthy();
  const second = await collections(headers, "sort=" + sort + "&cursor=" + first.nextCursor);
  expect(second).toMatchObject({ total: 14, sites: [], nextCursor: null });
  expect(second.entries).toEqual((await collections(headers, "sort=" + sort + "&page=1")).entries);
  expect([...first.entries!.slice(1), ...second.entries!]).toEqual(ids.sort().map(id =>
    ({ kind: "collection", id, name: "Empty", count: 0, updatedAt: 1, previews: [] })));
  expect((await feed(headers, "entries=collections&cursor=broken")).status).toBe(400);
});

it.each(["viewer", "commenter", "editor", "admin"])("removes revoked %s covers without exposing the previous count or time", async role => {
  const { id: ownerId } = await account(), reader = await signIn();
  const site = await publication({ ownerId });
  await folder(ownerId, "Other person's collection", site.id);
  await putUserSiteRole(rbacQuery, site.id, reader.id, role, ownerId);
  const id = await folder(reader.id, "Saved", site.id);
  expect(await collections(reader.headers)).toMatchObject({ total: 1, entries: [{ id, count: 1, previews: [{ slug: site.slug }] }] });
  await putUserSiteRole(rbacQuery, site.id, reader.id, null, ownerId);
  const page = await collections(reader.headers, "controls=cards");
  expect(page).toMatchObject({ total: 1, sites: [], entries: [{ id, updatedAt: 1, count: 0, previews: [] }] });
  for (const secret of [site.slug, "Other person's collection"]) expect(JSON.stringify(page)).not.toContain(secret);
  expect(await collections(reader.headers, "scope=collab")).toMatchObject({ total: 0, entries: [] });
});

it("keeps collections private in public discovery, for a guest and when signed out", async () => {
  const { id: ownerId, headers } = await signIn(), guest = await signIn();
  const site = await publication({ ownerId, visibility: "public" });
  await folder(ownerId, "Private name", site.id);
  const page = await collections(headers, "scope=public");
  expect(page).toMatchObject({ total: 0, sites: [], entries: [] });
  expect(JSON.stringify(page)).not.toContain("Private name");
  const login = await publication({ ownerId });
  await rbacQuery("INSERT INTO site_sharing_state(site_id,owner_id,audience,comments,source,updated_at) VALUES($1,$2,'login',1,'manual',1)", [login.id, ownerId]);
  const id = await folder(guest.id, "Mine", login.id);
  expect((await collections(guest.headers)).entries).toMatchObject([{ id, count: 1 }]);
  vi.stubEnv("RESLOPE_ALLOWED_EMAIL_DOMAINS", "work.example");
  vi.stubEnv("RESLOPE_GUEST_SIGN_IN", "1");
  const result = await collections(guest.headers);
  expect(result).toMatchObject({ viewer: { guest: true }, total: 1, entries: [{ id, count: 0, previews: [] }] });
  for (const secret of [login.slug, "Private name"]) expect(JSON.stringify(result)).not.toContain(secret);
  expect((await feed({}, "entries=collections")).status).toBe(401);
});

it.each(["mixed", "collections"])("matches collection and member tags independently with the same group rules in %s", async mode => {
  const list = mode === "mixed" ? mixed : collections;
  const { id: ownerId, headers } = await signIn();
  const first = await publication({ ownerId }), second = await publication({ ownerId });
  const full = await folder(ownerId, "Reports", first.id, second.id);
  const empty = await folder(ownerId, "Empty");
  const other = await publication({ ownerId });
  const partial = await folder(ownerId, "Partial", other.id);
  await setFolderTags(full, ["project:north", "type:report", "ready"], 1);
  await setFolderTags(empty, ["project:south", "type:report", "ready"], 1);
  await setFolderTags(partial, ["project:south", "type:report"], 1);
  await rbacQuery("INSERT INTO site_tags(site_id,tag,added_at) VALUES($1,'project:north',1),($1,'type:report',1),($1,'ready',1)", [first.id]);
  // A folder and its member cannot split the required tags between them.
  await rbacQuery("INSERT INTO site_tags(site_id,tag,added_at) VALUES($1,'ready',1)", [other.id]);
  const match = "tag=project:north&tag=project:south&tag=type:report&tag=ready";
  expect(await list(headers, match)).toMatchObject({ total: 2, sites: [], nextCursor: null, entries: [
    { id: full, count: 2 }, { id: empty, count: 0, previews: [] },
  ] });
  expect((await list(headers, match + "&scope=owned")).entries).toMatchObject([{ id: full, count: 2 }]);
  expect(await list(headers, match + "&scope=public")).toMatchObject({ total: 0, entries: [] });
  await setFolderTags(full, [], 2);
  expect((await list(headers, match)).entries).toMatchObject([{ id: full, count: 1, previews: [{ slug: first.slug }] }, { id: empty }]);
});

it("pages tag-only matches and searches literal tag fragments without repeating a name match", async () => {
  const { id: ownerId, headers } = await signIn();
  const ids = [];
  for (let i = 0; i < 13; i++) {
    const id = await folder(ownerId, i === 0 ? "Quartzore_cove" : "Reports");
    await setFolderTags(id, ["project:quartzore_cove", "quartzore_cove"], 1);
    ids.push(id);
  }
  await setFolderTags(await folder(ownerId, "Other"), ["quartzorexcove"], 1);
  for (const list of [mixed, collections, search]) {
    const read = (params: string) => list === search ? search(headers, "QUARTZORE_COV", params) : list(headers, "tag=quartzore_cove&" + params);
    const first = await read("");
    expect(first).toMatchObject({ total: 13, sites: [] });
    expect(first.nextCursor).toBeTruthy();
    const last = await read("cursor=" + first.nextCursor);
    expect(last).toMatchObject({ total: 13, nextCursor: null });
    expect([...first.entries!, ...last.entries!]).toMatchObject(ids.sort().map(id => ({ kind: "collection", id, count: 0 })));
  }
});

it("does not expose another person's collection tags through an artifact grant", async () => {
  const { id: ownerId, headers } = await signIn(), reader = await signIn();
  const site = await publication({ ownerId });
  await putUserSiteRole(rbacQuery, site.id, reader.id, "viewer", ownerId);
  const id = await folder(ownerId, "Confidential", site.id);
  const saved = await folder(reader.id, "Saved", site.id);
  expect((await mixed(reader.headers)).entries).toMatchObject([{ count: 1, previews: [{ slug: site.slug }] }]);
  const pages = () => Promise.all([mixed(reader.headers, "tag=quartzore"), collections(reader.headers, "tag=quartzore"), search(reader.headers, "quartz")]);
  const before = await pages();
  await setFolderTags(id, ["quartzore"], 1);
  expect((await mixed(headers, "tag=quartzore")).entries).toMatchObject([{ id }]);
  expect(await pages()).toEqual(before);
  await setFolderTags(saved, ["quartzore"], 1);
  await putUserSiteRole(rbacQuery, site.id, reader.id, null, ownerId);
  for (const page of await pages()) {
    expect(page).toMatchObject({ total: 1, entries: [{ id: saved, count: 0, previews: [] }] });
    expect(JSON.stringify(page)).not.toContain(site.slug);
  }
});
