import { __resetStorageForTests } from "@/lib/storage";
import { beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MAX_FOLDERS } from "@reslope/contracts/folders";
import { closeDbForTests } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import * as store from "@/lib/db-folders";
import { getSiteBySlug, softDeleteSite } from "@/lib/db-sites";
import { createSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import * as service from "@/lib/filing-service";
import * as api from "@/lib/application/account/filing";
import { POST as importFolders } from "@/lib/application/account/folder-import";
import { setSiteOwnerIfUnowned } from "./fixtures/legacy-identity";

const origin = "https://hub.example", base = origin + "/api/v1/me/folders";
beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "folders-"));
  vi.stubEnv("RESLOPE_DATA_DIR", root);
  vi.stubEnv("RESLOPE_PUBLIC_URL", origin);
  vi.stubEnv("RESLOPE_RATE_LIMIT", "off");
  return async () => {
    await closeDbForTests();
    __resetStorageForTests();
    vi.unstubAllEnvs();
    rmSync(root, { force: true, recursive: true });
  };
});

const protocol = { "x-forwarded-proto": "https" };
function request(cookie = "", method = "GET", suffix = "", data?: object) {
  const headers = new Headers({ ...protocol, origin });
  if (cookie) headers.set("cookie", cookie);
  if (data) headers.set("content-type", "application/json");
  return new Request(base + suffix, { method, headers, body: JSON.stringify(data) });
}
async function member(name = "a") {
  const { id } = await upsertUser({ authProvider: "t", providerSubject: name, email: name + "@x.test", emailVerified: true });
  const session = await mintSession(new Request(origin, { headers: protocol }), id);
  const cookie = session.cookie.split(";")[0];
  async function publish(title: string) {
    const { site } = await createSite({ mode: "paste", html: "<title>" + title + "</title><body>x</body>" }, {});
    expect(await setSiteOwnerIfUnowned(site.id, id)).toBe(true);
    return site.slug;
  }
  const folder = (key: string, label: string, createdAt: number, limit = 50) =>
    store.insertFolder({ id: key, userId: id, name: label, createdAt }, limit);
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  return {
    id, cookie, folder, publish,
    create: (name: string) => api.POST(request(cookie, "POST", "", { name })),
    list: async () => (await api.GET(request(cookie))).json(),
    rename: (key: string, name: string) => api.PATCH(request(cookie, "PATCH", "/" + key, { name }), params(key)),
    remove: (key: string) => api.DELETE(request(cookie, "DELETE", "/" + key), params(key)),
    file: (slug: string, folderId: string | null) => api.PUT(request(cookie, "PUT", "/assignments", { slug, folderId })),
  };
}

it("orders each account independently and counts only its own folders toward the limit", async () => {
  const a = await member(), b = await member("b");
  expect(await a.folder("f0", "Home", 20)).toBe(true);
  expect(await a.folder("f1", "Work", 10)).toBe(true);
  expect(await b.folder("fb", "Theirs", 30)).toBe(true);
  expect((await store.listFolders(a.id)).map(row => [row.name, row.sort])).toEqual([["Home", 0], ["Work", 1]]);
  expect(await a.folder("f2", "Over", 40, 2)).toBe(false);
  expect(await store.listFolders(a.id)).toHaveLength(2);
  expect((await store.listFolders(b.id)).map(row => row.name)).toEqual(["Theirs"]);
});
it("preserves the existing assignment when another user's folder is supplied", async () => {
  const a = await member(), b = await member("b");
  await a.folder("f0", "Home", 20);
  await a.folder("f1", "Work", 10);
  await b.folder("fb", "Theirs", 30);
  const slug = await a.publish("one"), siteId = (await getSiteBySlug(slug))!.id;
  expect(await store.setFolderAssignment(a.id, siteId, "f1", 1)).toBe(true);
  expect(await store.setFolderAssignment(a.id, siteId, "fb", 1)).toBe(false);
  expect(await store.listFolderAssignments(a.id)).toEqual([{ siteId, slug, folderId: "f1" }]);
});
it("removes a deleted artifact from its folder without deleting the folder", async () => {
  const a = await member(), slug = await a.publish("gone");
  const site = (await getSiteBySlug(slug))!;
  await a.folder("f1", "Work", 1);
  await store.setFolderAssignment(a.id, site.id, "f1", 1);
  await softDeleteSite(site.id);
  expect(await store.listFolderAssignments(a.id)).toEqual([]);
  expect(await store.listFolders(a.id)).toHaveLength(1);
});

it("refuses a blank label at the service boundary", async () => {
  await expect(service.createUserFolder((await member()).id, "   ")).rejects.toBeInstanceOf(service.FolderError);
});
async function fullShelf(userId: string) {
  for (let n = 0; n < MAX_FOLDERS; n++) await service.createUserFolder(userId, "f" + n);
  return (await store.listFolders(userId))[0];
}
it("refuses creation past the limit and still allows the owner to file, rename and delete", async () => {
  const a = await member();
  const first = await fullShelf(a.id);
  await expect(service.createUserFolder(a.id, "one too many")).rejects.toThrow(/At most/);
  const slug = await a.publish("mine");
  await service.assignUserSite(a.id, slug, first.id);
  await service.assignUserSite(a.id, slug, null);
  expect((await service.getFolderState(a.id)).assign).toEqual({});
  await service.updateUserFolder(a.id, first.id, { name: "  renamed  " });
  expect((await store.listFolders(a.id)).find(row => row.id === first.id)?.name).toBe("renamed");
  await service.deleteUserFolder(a.id, first.id);
  expect((await store.listFolders(a.id)).map(row => row.id)).not.toContain(first.id);
});

it.each(["foreign site", "missing site", "missing folder", "foreign rename", "foreign delete"])("returns 404 for %s", async mode => {
  const a = await member(), b = await member("b"), { id } = await fullShelf(a.id);
  const mine = await a.publish("mine"), theirs = await b.publish("theirs");
  await service.assignUserSite(a.id, mine, id);
  const cases: Record<string, () => Promise<unknown>> = {
    "foreign site": () => service.assignUserSite(a.id, theirs, id),
    "missing site": () => service.assignUserSite(a.id, "nope", id),
    "missing folder": () => service.assignUserSite(a.id, mine, "fld_not_mine"),
    "foreign rename": () => service.updateUserFolder(b.id, id, { name: "hijack" }),
    "foreign delete": () => service.deleteUserFolder(b.id, id),
  };
  const unfiled = mode === "foreign rename" || mode === "foreign delete";
  if (unfiled) await service.assignUserSite(a.id, mine, null);
  await expect(cases[mode]()).rejects.toMatchObject({ statusCode: 404 });
  expect((await service.getFolderState(a.id)).assign).toEqual(unfiled ? {} : { [mine]: id });
});

it("matches names without case, fills gaps, and skips existing, unknown and foreign assignments", async () => {
  const a = await member(), b = await member("b");
  const work = await service.createUserFolder(a.id, "Work");
  const filed = await a.publish("already filed"), free = await a.publish("unfiled"), theirs = await b.publish("theirs");
  await service.assignUserSite(a.id, filed, work.id);
  const folders = ["work", "Drafts", "  "].map((name, i) => ({ id: "L" + (i + 1), name, createdAt: i + 1 }));
  const result = await service.importFolderState(a.id, { folders,
    assign: { [filed]: "L2", [free]: "L2", [theirs]: "L1", "no-such-slug": "L1" } });
  expect(result.report).toEqual({ foldersCreated: 1, foldersMatched: 1, sitesFiled: 1, sitesSkipped: 3 });
  expect(result.state.folders.map(row => row.name)).toEqual(["Work", "Drafts"]);
  expect(result.state.assign).toEqual({ [filed]: work.id, [free]: result.state.folders[1].id });
  const again = await service.importFolderState(a.id, { folders: [{ id: "L1", name: "Work", createdAt: 1 }], assign: { [filed]: "L1" } });
  expect(again.report).toEqual({ foldersCreated: 0, foldersMatched: 1, sitesFiled: 0, sitesSkipped: 1 });
});

it("requires a session to list", async () => {
  expect((await api.GET(request())).status).toBe(401);
});
it("requires an origin on a browser write", async () => {
  const post = request((await member()).cookie, "POST", "", { name: "x" });
  post.headers.delete("origin");
  expect((await api.POST(post)).status).toBe(401);
});
it("rejects an empty name over HTTP", async () => {
  expect((await (await member()).create("")).status).toBe(400);
});
async function filed() {
  const a = await member(), b = await member("b");
  const response = await a.create("  Q3   reports ");
  expect(response.status).toBe(201);
  const { folder } = await response.json();
  expect(folder.name).toBe("Q3 reports");
  const slug = await a.publish("site");
  expect((await a.file(slug, folder.id)).status).toBe(200);
  return { a, b, slug, id: folder.id as string };
}
it.each(["rename", "delete", "file"])("conceals another account's folder during HTTP %s", async mode => {
  const { b, id, slug } = await filed();
  const result = await (mode === "file" ? b.file(slug, id) : mode === "delete" ? b.remove(id) : b.rename(id, "hijack"));
  expect(result.status).toBe(404);
  expect(await b.list()).toEqual({ folders: [], assign: {} });
});
it("returns the renamed folder with membership, then the empty shelf after unfiling and deletion", async () => {
  const { a, b, id, slug } = await filed();
  expect((await a.rename(id, "Reports")).status).toBe(200);
  expect(await a.list()).toEqual({ folders: [expect.objectContaining({ id, name: "Reports" })], assign: { [slug]: id } });
  expect(await b.list()).toEqual({ folders: [], assign: {} });
  expect((await a.file(slug, null)).status).toBe(200);
  expect((await a.remove(id)).status).toBe(200);
  expect(await a.list()).toEqual({ folders: [], assign: {} });
});

it("imports the browser format verbatim and accepts unreadable storage as empty", async () => {
  const a = await member(), slug = await a.publish("local"), name = "From this browser";
  const payload = { v: 1, folders: [{ id: "f_abc", name, createdAt: 1 }], assign: { [slug]: "f_abc", ghost: "f_abc" } };
  const result = await importFolders(request(a.cookie, "POST", "/import", payload));
  expect(result.status).toBe(200);
  const body = await result.json();
  expect(body.folders).toMatchObject([{ name }]);
  expect(body.assign).toEqual({ [slug]: body.folders[0].id });
  expect(body.report).toEqual({ foldersCreated: 1, foldersMatched: 0, sitesFiled: 1, sitesSkipped: 1 });
  const bad = new Request(base + "/import", { method: "POST", headers: { origin, cookie: a.cookie, ...protocol }, body: "not json" });
  expect((await importFolders(bad)).status).toBe(200);
});
