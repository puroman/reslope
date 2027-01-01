import { unzipSync } from "fflate";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rbacQuery } from "@/lib/db";
import { hostedSiteReader } from "@/lib/hosted-site-reader";
import { getMedia } from "@/lib/storage";
import { sweepMedia } from "@/lib/site-media";
import { account, call, grant, liveSite, sitesOff, sitesOn, visitor } from "./fixtures/sites-api";

beforeEach(() => sitesOn());
afterEach(sitesOff);

const rules = (publicFields = ["slug", "title", "body", "cover"]) => JSON.stringify({
  schemaVersion: 1, collections: { posts: { public: true, publicFields, fields: { slug: { type: "slug", required: true }, title: { type: "string" }, body: { type: "markdown" }, cover: { type: "asset" }, hidden: { type: "asset" } } } },
  routes: [{ path: "/blog/:slug", template: "templates/post.html", collection: "posts", lookup: "slug" }],
});
const files = { "reslope.site.json": rules(), "public/index.html": "<h1>Home</h1>", "templates/post.html": "{{ record.title }}" };
const picture = async (width = 1200, color = "#c33") => (await sharp({ create: { width, height: Math.round(width / 2), channels: 3, background: color } }).png().toBuffer()).toString("base64");
type Live = Awaited<ReturnType<typeof liveSite>>;
const upload = async (site: Live, more: object = {}) => (await site.ask("POST", site.at + "/site/media", { content: await picture(), name: "Grüne Straße.PNG", alt: "A street", ...more })).media;
const show = (site: Live, id: string, field = "cover") => site.ask("POST", site.at + "/records/posts", { id: "a", data: { slug: "a", title: "A", [field]: id }, publish: true });
const code = async (token: string, method: string, path: string, body?: unknown) => { const answer = await call(token, method, path, body); return answer.json?.code ?? answer.status; };

describe("the media store", () => {
  it("serves an object only while published content shows it", async () => {
    const site = await liveSite(await account(), files), visit = visitor(), media = await upload(site);
    expect(media).toMatchObject({ type: "image/png", width: 1200, height: 600, alt: "A street", usedBy: [] });
    expect(media.path).toMatch(/^\/_media\/[a-f0-9]{32}\/grune-strasse\.png$/);
    expect(media.variants.map((one: { width: number }) => one.width)).toEqual([480, 960]);
    const at = site.host + media.path, small = site.host + media.variants[0].path;
    expect((await visit(at)).status).toBe(404);
    await site.ask("POST", site.at + "/records/posts", { id: "a", data: { slug: "a", title: "A", cover: media.id } });
    expect((await visit(at)).status).toBe(404);
    const { record } = await site.ask("GET", site.at + "/records/posts/a");
    await site.ask("POST", site.at + "/records/posts/a/publish", { revision: record.revision.id });
    const first = await visit(at);
    expect([first.status, first.headers.get("content-type"), first.headers.get("cache-control"), first.headers.get("x-content-type-options")]).toEqual([200, "image/png", "public, max-age=0, no-cache", "nosniff"]);
    expect([(await visit(small)).status, (await visit(small)).headers.get("content-type")]).toEqual([200, "image/webp"]);
    const etag = first.headers.get("etag")!;
    expect((await visit(at, { "if-none-match": etag })).status).toBe(304);
    expect((await visit(at, { range: "bytes=0-7" })).status).toBe(206);
    expect((await visit(at, {}, "HEAD")).status).toBe(200);
    expect((await visit(site.host + media.path.replace("grune", "other"))).status).toBe(404);
    const state = await hostedSiteReader.state(site.host) as { version: string };
    expect((await hostedSiteReader.records(site.host, state.version, { collection: "posts", limit: 1, offset: 0 }))!.media).toMatchObject({ [media.id]: { url: media.path, alt: "A street", width: 1200 } });

    await site.ask("POST", site.at + "/records/posts/a/unpublish", {});
    for (const headers of [{}, { "if-none-match": etag }, { range: "bytes=0-7" }] as Record<string, string>[]) expect((await visit(at, headers)).status).toBe(404);
  });

  it("counts a field that is not public as no use", async () => {
    const site = await liveSite(await account(), files), media = await upload(site), visit = visitor();
    await show(site, media.id, "hidden");
    expect((await visit(site.host + media.path)).status).toBe(404);
    const next = await site.ask("PATCH", site.at + "/site/files", { set: { "reslope.site.json": rules(["slug", "title", "hidden"]) } });
    await site.ask("POST", site.at + "/site/publish", { version: next.version });
    expect((await visit(site.host + media.path)).status).toBe(200);
  });

  it("finds objects in the text of an article and in the files of a version", async () => {
    const site = await liveSite(await account(), files), visit = visitor(), inText = await upload(site), inPage = await upload(site, { content: await picture(300) });
    await site.ask("POST", site.at + "/records/posts", { id: "a", data: { slug: "a", title: "A", body: `Look: ![A street](${inText.id})` }, publish: true });
    expect((await visit(site.host + inText.path)).status).toBe(200);
    const next = await site.ask("PATCH", site.at + "/site/files", { set: { "public/index.html": `<img src="${inPage.path}" alt="">` } });
    expect((await visit(site.host + inPage.path)).status).toBe(404);
    await site.ask("POST", site.at + "/site/publish", { version: next.version });
    expect((await visit(site.host + inPage.path)).status).toBe(200);
    expect((await visit(site.host + inText.path)).status).toBe(200);
    expect((await site.ask("GET", site.at + `/site/media/${inPage.id}`)).media.usedBy).toEqual([`version:${next.version}`]);
  });

  it("keeps what is published until nothing shows it", async () => {
    const site = await liveSite(await account(), files), media = await upload(site);
    await show(site, media.id);
    const refused = await call(site.token, "DELETE", site.at + `/site/media/${media.id}`);
    expect([refused.status, refused.json.code, refused.json.details.usedBy]).toEqual([409, "media_in_use", ["record:posts/a"]]);
    expect(await code(site.token, "PATCH", site.at + `/site/media/${media.id}`, { alt: "Another" })).toBe("media_in_use");
    const replaced = await site.ask("POST", site.at + `/site/media/${media.id}/replace`, { content: await picture(700, "#3c3") });
    expect(replaced).toMatchObject({ media: { alt: "A street", name: media.name }, replaces: { id: media.id, replacedBy: replaced.media.id } });
    await site.ask("PATCH", site.at + "/records/posts/a", { data: { cover: replaced.media.id }, publish: true });
    expect((await visitor()(site.host + media.path)).status).toBe(404);
    await site.ask("DELETE", site.at + `/site/media/${media.id}`);
    await expect(getMedia().read(site.id, media.id, "original")).rejects.toThrow();
    expect((await site.ask("GET", site.at + "/site/media")).media.map((one: { id: string }) => one.id)).toEqual([replaced.media.id]);
  });

  it("looks at the content of a file and not at its name", async () => {
    const site = await liveSite(await account(), files), send = (text: string, name: string) => call(site.token, "POST", site.at + "/site/media", { content: Buffer.from(text).toString("base64"), name });
    expect((await send("<script>alert(1)</script>", "a.png")).json.code).toBe("unsupported_media");
    expect((await send("<html><svg></svg></html>", "a.svg")).json.code).toBe("unsupported_media");
    const svg = (await send('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>', "logo.svg")).json.media, pdf = (await send("%PDF-1.7\n", "Price list.pdf")).json.media;
    expect([svg.type, svg.variants, pdf.type, pdf.name]).toEqual(["image/svg+xml", [], "application/pdf", "price-list.pdf"]);
    await show(site, svg.id);
    const page = await visitor()(site.host + svg.path, { "sec-fetch-dest": "document" });
    expect([page.headers.get("content-security-policy"), page.headers.get("content-disposition")]).toEqual([expect.stringContaining("sandbox"), "attachment"]);
    expect(await code(site.token, "POST", site.at + "/site/media", { content: "***" })).toBe("invalid_input");
  });

  it("limits the size, and belongs to one site", async () => {
    await sitesOff(); sitesOn({ RESLOPE_SITES_MEDIA_MAX_BYTES: "2000" });
    const owner = await account(), site = await liveSite(owner, files), media = await upload(site, { content: await picture(40) });
    expect(await code(site.token, "POST", site.at + "/site/media", { content: Buffer.alloc(3000).toString("base64") })).toBe("media_too_large");
    const { token } = await grant(site.managing, { scopes: ["sites:write"], allowCreate: true }), other = await call(token, "POST", "/api/v1/sites", { title: "Other", files }), at = `/api/v1/artifacts/${other.json.site.slug}`;
    expect(await code(token, "GET", `${at}/site/media/${media.id}`)).toBe("not_found");
    expect(await code(token, "GET", `${site.at}/site/media/${media.id}`)).toBe("not_found");
  });

  it("removes what nothing names any more, after a while", async () => {
    const site = await liveSite(await account(), files), used = await upload(site), unused = await upload(site), day = 86_400_000, now = Date.now();
    await show(site, used.id);
    // Only its history names it from here on, and a rollback needs it.
    await site.ask("PATCH", site.at + "/records/posts/a", { data: { cover: null }, publish: true });
    await sweepMedia(now + 2 * day);
    expect((await site.ask("GET", site.at + "/site/media")).media).toHaveLength(2);
    await sweepMedia(now + 40 * day);
    expect((await site.ask("GET", site.at + "/site/media")).media.map((one: { id: string }) => one.id)).toEqual([used.id]);
    await expect(getMedia().read(site.id, unused.id, "original")).rejects.toThrow();
  });
});

describe("the content of a site as one file", () => {
  it("moves to another site with its pictures, as drafts or as it was published", async () => {
    const owner = await account(), site = await liveSite(owner, files), media = await upload(site);
    await show(site, media.id);
    await site.ask("PATCH", site.at + "/records/posts/a", { data: { title: "In work" } });
    const content = await site.ask("GET", site.at + "/site/content?media=true");
    expect(content).toMatchObject({ records: [{ id: "a", data: { title: "In work" }, published: { title: "A" } }], media: [{ id: media.id, alt: "A street" }] });
    const { token } = await grant(site.managing, { scopes: ["sites:write", "sites:publish"], allowCreate: true }), made = await call(token, "POST", "/api/v1/sites", { title: "Copy", files }), at = `/api/v1/artifacts/${made.json.site.slug}`;
    const imported = await call(token, "POST", at + "/site/content", { content, publish: true });
    expect(imported.json, imported.text).toMatchObject({ records: 1, published: 1, media: [{ from: media.id }] });
    const copy = (await call(token, "GET", at + "/records/posts/a")).json;
    expect(copy).toMatchObject({ data: { title: "In work", cover: imported.json.media[0].id }, record: { published: true, changed: true } });
    expect(imported.json.media[0].id).not.toBe(media.id);
  });

  it("is part of the export and of the purge of an artifact", async () => {
    const owner = await account(), site = await liveSite(owner, files), media = await upload(site);
    await show(site, media.id);
    const answer = await call(owner, "GET", `${site.at}/export?include_data=1`);
    expect(answer.status).toBe(200);
    const { routes } = await import("./fixtures/page-routes"), { origin } = await import("./fixtures/sites-api");
    const zip = unzipSync(new Uint8Array(await (await routes("", new AbortController().signal).fetch(new Request(`${origin}${site.at}/export?include_data=1`, { headers: { cookie: owner.cookie } }))).arrayBuffer()));
    expect(Object.keys(zip)).toEqual(expect.arrayContaining([".artifact-data/site/content.json", `.artifact-data/site/media/${media.id}/${media.name}`]));
    const { getCleanup } = await import("@/lib/storage");
    await getCleanup().removeSite(site.id);
    await expect(getMedia().read(site.id, media.id, "original")).rejects.toThrow();
  });

  it("counts toward the storage of the owner", async () => {
    const owner = await account(), site = await liveSite(owner, files), { readOwnerUsage } = await import("@/lib/quota-usage"), before = await readOwnerUsage(rbacQuery, { userId: owner.id }), media = await upload(site);
    const [{ bytes }] = await rbacQuery("SELECT bytes FROM hosted_sites_media WHERE id=$1", [media.id]);
    expect((await readOwnerUsage(rbacQuery, { userId: owner.id })).bytes - before.bytes).toBe(Number(bytes));
  });
});
