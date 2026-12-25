import { afterEach, expect, it, vi } from "vitest";
import { POST as edit } from "@/lib/application/edit";
import { POST as copy } from "@/lib/application/fork";
import { POST as restore } from "@/lib/application/rollback";
import { DELETE as remove, GET as details, PATCH as rename } from "@/lib/application/site";
import { GET as catalogue, POST as publish } from "@/lib/application/site-collection";
import { getSiteBySlug, listAudit } from "@/lib/db-sites";
import { createEditToken } from "@/lib/metadata-model";
import { createSite, listVersions } from "@/lib/sites";

afterEach(() => { vi.unstubAllEnvs(); });

const root = "http://x/";
const collection = root + "api/v1/artifacts";
const context = (slug: string) => ({ params: Promise.resolve({ slug }) });
const header = (token: string) => ({ "x-edit-token": token });
const body = (value: string) => "<body>" + value + "</body>";
type Link = { slug: string; editToken: string };

function json(url: string, data: object, headers: Record<string, string>, method = "POST") {
  return new Request(url, {
    method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(data),
  });
}

function checkFormat(token: string) {
  expect(token).toHaveLength(24);
  expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
}

async function checkLink(link: Link, currentVersionId: string) {
  const stored = await getSiteBySlug(link.slug);
  expect(stored).toMatchObject({ currentVersionId, editToken: link.editToken, deletedAt: null });
  return stored!;
}

async function create(title: string, text = "x") {
  const html = "<title>" + title + "</title>" + body(text);
  const response = await publish(json(collection, { mode: "paste", html }, {}));
  expect(response.status).toBe(200);
  const link: Link & { versionId: string } = await response.json();
  expect(link.slug).toBeTruthy();
  checkFormat(link.editToken);
  await checkLink(link, link.versionId);
  return link;
}

function read(link: Link) {
  const request = new Request(collection + "/" + link.slug, { headers: header(link.editToken) });
  return details(request, context(link.slug));
}

function write(slug: string, value: string, headers: Record<string, string>, query = "") {
  const url = collection + "/" + slug + "/edit" + query;
  return edit(json(url, { content: body(value) }, headers), context(slug));
}

it("generates URL-safe edit links of the expected length", () => {
  checkFormat(createEditToken());
});

it("assigns the same token format to a site created directly", async () => {
  const { site } = await createSite({ mode: "paste", html: "<title>Tok</title><body>x</body>" });
  checkFormat(site.editToken);
});

it("gives an anonymous publisher the link stored for the new site", async () => {
  await create("T");
});

// Each later refusal follows the same requests on the same site, including the successful save.
it.each(["missing header", "originless query", "wrong header"])("checks the edit link through %s", async step => {
  const link = await create("E", "one");
  const { slug, editToken } = link;
  expect((await write(slug, "two", {})).status).toBe(403);
  await checkLink(link, link.versionId);
  if (step === "missing header") return;

  const saved = await write(slug, "two", header(editToken));
  expect(saved.status).toBe(200);
  const { versionId } = await saved.json();
  expect(versionId).not.toBe(link.versionId);
  await checkLink(link, versionId);

  const query = await write(slug, "three", {}, "?t=" + encodeURIComponent(editToken));
  expect(query.status).toBe(401);
  await checkLink(link, versionId);
  if (step === "originless query") return;

  expect((await write(slug, "four", header("not-the-token"))).status).toBe(403);
  await checkLink(link, versionId);
  expect((await listVersions(slug))?.map(row => row.id)).toEqual([versionId, link.versionId]);
});

it("retains the first site and deletes the second with its own token", async () => {
  const first = await create("DA");
  const denied = await remove(new Request(root, { method: "DELETE" }), context(first.slug));
  expect(denied.status).toBe(403);
  await checkLink(first, first.versionId);

  const second = await create("DB");
  const request = new Request(root, { method: "DELETE", headers: header(second.editToken) });
  const response = await remove(request, context(second.slug));
  expect(response.status).toBe(200);
  expect((await response.json()).deleted).toBe(true);
  expect((await getSiteBySlug(second.slug))?.deletedAt).toBeTruthy();
  await checkLink(first, first.versionId);
});

it("renames on retry with the link while leaving the publication unchanged", async () => {
  const link = await create("RN");
  const patch = (headers: Record<string, string>) =>
    rename(json(root, { title: "新名字" }, headers, "PATCH"), context(link.slug));
  expect((await patch({})).status).toBe(403);
  expect((await checkLink(link, link.versionId)).title).toBe("RN");
  expect((await patch(header(link.editToken))).status).toBe(200);
  expect((await checkLink(link, link.versionId)).title).toBe("新名字");
});

it("requires the link even when restoring the version just read", async () => {
  const link = await create("RB", "one");
  const headers = header(link.editToken);
  const saved = await write(link.slug, "two", headers);
  expect(saved.status).toBe(200);
  const current = (await saved.json()).versionId;
  await checkLink(link, current);
  const response = await read(link);
  expect(response.status).toBe(200);
  const { site } = await response.json();
  expect(site.currentVersionId).toBe(current);
  const target = { versionId: site.currentVersionId };
  expect((await restore(json(root, target, {}), context(link.slug))).status).toBe(403);
  await checkLink(link, current);
  const restored = await restore(json(root, target, headers), context(link.slug));
  expect(restored.status).toBe(200);
  const id = (await restored.json()).versionId;
  expect(id).not.toBe(current);
  await checkLink(link, id);
});

it("accepts the configured publishing bearer after a credential-free edit fails", async () => {
  const link = await create("Admin");
  vi.stubEnv("RESLOPE_PUBLISH_API_TOKEN", "s3cret");
  expect((await write(link.slug, "z", {})).status).toBe(403);
  await checkLink(link, link.versionId);
  const response = await write(link.slug, "z", { authorization: "Bearer s3cret" });
  expect(response.status).toBe(200);
  await checkLink(link, (await response.json()).versionId);
});

it("issues an independent link at each generation of an anonymous copy", async () => {
  const source = await create("Src");
  async function duplicate(parent: Link) {
    const request = new Request(root, { method: "POST", headers: header(parent.editToken) });
    const response = await copy(request, context(parent.slug));
    expect(response.status).toBe(200);
    const child: Link = await response.json();
    expect(child.slug).toBeTruthy();
    expect(child.slug).not.toBe(parent.slug);
    checkFormat(child.editToken);
    expect(child.editToken).not.toBe(parent.editToken);
    expect((await getSiteBySlug(child.slug))?.editToken).toBe(child.editToken);
    return child;
  }
  const first = await duplicate(source);
  await checkLink(source, source.versionId);
  const second = await duplicate(first);
  expect(second.slug).not.toBe(source.slug);
  expect(second.editToken).not.toBe(source.editToken);
  expect((await getSiteBySlug(first.slug))?.editToken).toBe(first.editToken);
  await checkLink(source, source.versionId);
});

function checkRedaction(value: unknown, token: string) {
  const payload = JSON.stringify(value);
  for (const field of ["editToken", "edit_token", token]) expect(payload).not.toContain(field);
}

it("omits the token from site details even when the reader supplied it", async () => {
  const link = await create("Leak");
  const response = await read(link);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.site).toBeTruthy();
  expect(result.editToken).toBeUndefined();
  expect(result.site.editToken).toBeUndefined();
  checkRedaction(result, link.editToken);
});

it("omits both token field spellings from every listed site", async () => {
  const link = await create("ListLeak");
  const response = await catalogue();
  expect(response.status).toBe(200);
  const { sites } = await response.json();
  expect(sites.length).toBeGreaterThan(0);
  for (const site of sites) expect(site.editToken).toBeUndefined();
  checkRedaction(sites, link.editToken);
});

it("accepts a save from a page whose browser editor was open before the editor was removed", async () => {
  const link = await create("Timetable");
  const change = { content: body("Evening"), method: "visual" };
  const save = (headers: Record<string, string>) => edit(json(collection + "/" + link.slug + "/edit", change, headers), context(link.slug));
  const { id } = (await getSiteBySlug(link.slug))!;
  expect((await save({})).status).toBe(403);
  expect((await listAudit(id)).map(row => row.action)).not.toContain("edit");
  expect((await save(header(link.editToken))).status).toBe(200);
  expect((await listAudit(id)).find(row => row.action === "edit")).toMatchObject({ method: "visual" });
});
