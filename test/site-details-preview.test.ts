import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { createId } from "@/lib/metadata-model";
import { createSite, editSite } from "@/lib/sites";
import { mintSession } from "@/lib/session";
import { autoCard, firstHeading, renderCardHtml } from "@/lib/site-preview";
import { normalizeDescription } from "@/lib/site-details";
import { testAudit } from "./helpers";

const IMAGE = new Uint8Array([0x52, 0x49, 0x46, 0x46, 9, 9, 9, 9]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest-of-png")]);
let server: Server;
let requests: { path: string; url: string; html: string }[] = [];
beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await new Response(req as unknown as ReadableStream, { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData().catch(() => null);
    const file = body?.get("files");
    requests.push({ path: req.url ?? "", url: String(body?.get("url") ?? ""), html: file instanceof Blob ? await file.text() : "" });
    res.writeHead(200, { "content-type": "image/webp" }).end(Buffer.from(IMAGE));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  process.env.RESLOPE_GOTENBERG_URL = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  process.env.RESLOPE_PUBLIC_URL = "https://artifacts.test";
});
afterAll(async () => {
  delete process.env.RESLOPE_GOTENBERG_URL;
  delete process.env.RESLOPE_PUBLIC_URL;
  await new Promise((resolve) => server.close(resolve));
});
afterEach(async () => { requests = []; await closeDbForTests(); });

const origin = "https://artifacts.test";
async function actor() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("user"), email: createId("mail") + "@test.example", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, headers: { origin, cookie: cookie.split(";")[0], "content-type": "application/json" } };
}
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });
const put = (path: string, headers: Record<string, string>, body: unknown) => new Request(`${origin}${path}`, { method: "PUT", headers, body: JSON.stringify(body) });

describe("descriptions", () => {
  it("normalizes to one line of at most 200 characters", () => {
    expect(normalizeDescription("  Weekly\nchurn   review \u0007 ")).toBe("Weekly churn review");
    expect(() => normalizeDescription("x".repeat(201))).toThrow(/200/);
  });

  it("is set by editors without a new version, shown in lists and search, and matched by search", async () => {
    const owner = await actor(), stranger = await actor();
    const { site, version } = await createSite({ mode: "paste", html: "<h1>Quarterly numbers</h1>" }, { ownerId: owner.user.id });
    const { PUT, GET } = await import("@/lib/application/site-description");
    expect((await PUT(put(`/api/v1/artifacts/${site.slug}/description`, stranger.headers, { description: "nope" }), params(site.slug))).status).toBeGreaterThanOrEqual(403);
    const saved = await PUT(put(`/api/v1/artifacts/${site.slug}/description`, owner.headers, { description: "Churn by cohort for the Q3 board pack" }), params(site.slug));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ description: "Churn by cohort for the Q3 board pack" });
    expect(await (await GET(new Request(`${origin}/api/v1/artifacts/${site.slug}/description`, { headers: owner.headers }), params(site.slug))).json()).toEqual({ description: "Churn by cohort for the Q3 board pack" });
    const [current] = await rbacQuery("SELECT current_version_id FROM sites WHERE id=$1", [site.id]);
    expect(current.current_version_id).toBe(version.id);

    const { readDirectory } = await import("@/lib/browse-service");
    const { parseDirectoryQuery } = await import("@/lib/directory-query");
    const listed = await readDirectory({ userId: owner.user.id }, parseDirectoryQuery(new URLSearchParams(), "owned"));
    expect(JSON.stringify(listed)).toContain("Churn by cohort for the Q3 board pack");

    const { flushAfterResponseForTests: flushTextIndexForTests } = await import("@/lib/deferred-work");
    await flushTextIndexForTests();
    const { searchSites } = await import("@/lib/lookup");
    const hits = await searchSites({ userId: owner.user.id }, "cohort", 10);
    expect(hits.map((hit) => hit.slug)).toContain(site.slug);
    expect(hits.find((hit) => hit.slug === site.slug)?.description).toBe("Churn by cohort for the Q3 board pack");
    expect((await PUT(put(`/api/v1/artifacts/${site.slug}/description`, owner.headers, { description: "Retention by plan" }), params(site.slug))).status).toBe(200);
    expect((await searchSites({ userId: owner.user.id }, "retention", 10)).map((hit) => hit.slug)).toContain(site.slug);

    expect((await PUT(put(`/api/v1/artifacts/${site.slug}/description`, owner.headers, { description: "" }), params(site.slug))).status).toBe(200);
    expect(await (await GET(new Request(`${origin}/api/v1/artifacts/${site.slug}/description`, { headers: owner.headers }), params(site.slug))).json()).toEqual({ description: null });
    await (await import("@/lib/thumbnails")).flushThumbnailsForTests();
  });
});

describe("custom previews and server cards", () => {
  it("renders a card for a single page from fields alone, without a new content version, and changes the image address", async () => {
    const owner = await actor();
    const { site, version } = await createSite({ mode: "paste", html: "<h1>Plain page</h1>" }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests, readThumbnail } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    expect(requests.map((r) => r.path)).toEqual(["/forms/chromium/screenshot/url"]);
    requests = [];

    const { PUT, GET } = await import("@/lib/application/site-preview");
    const res = await PUT(put(`/api/v1/artifacts/${site.slug}/preview`, owner.headers, { card: { headline: "Churn <review>", summary: "Q3 by cohort", facts: ["Cloud", "Q3 2026"], accent: "#ff3366" } }), params(site.slug));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ source: "card", revision: 1 });
    await flushThumbnailsForTests();
    expect(requests.map((r) => r.path)).toEqual(["/forms/chromium/screenshot/url", "/forms/chromium/screenshot/html"]);
    expect(requests[0].url).toMatch(/\?__artifact_frame=1$/);
    expect(requests[1].html).toContain("Churn &lt;review&gt;");
    expect(requests[1].html).toContain("Q3 2026");
    expect(requests[1].html).not.toMatch(/<script/i);
    const [current] = await rbacQuery("SELECT current_version_id FROM sites WHERE id=$1", [site.id]);
    expect(current.current_version_id).toBe(version.id);
    expect((await readThumbnail(site.id))?.versionId).toBe(`${version.id}.p1`);
    expect(await (await GET(new Request(`${origin}/api/v1/artifacts/${site.slug}/preview`, { headers: owner.headers }), params(site.slug))).json()).toMatchObject({ source: "card", revision: 1, card: { headline: "Churn <review>" } });

    requests = [];
    await editSite(site.slug, { content: "<h1>Plain page v2</h1>" }, testAudit());
    await flushThumbnailsForTests();
    expect(requests.map((r) => r.path)).toEqual(["/forms/chromium/screenshot/url", "/forms/chromium/screenshot/html"]);
  });

  it("uses a PNG as is, strips scripts from HTML previews, and falls back to the page after DELETE", async () => {
    const owner = await actor();
    const { site } = await createSite({ mode: "paste", html: "<h1>Page</h1>" }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests, readThumbnail } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests(); requests = [];
    const { PUT, DELETE } = await import("@/lib/application/site-preview");
    expect((await PUT(put(`/api/v1/artifacts/${site.slug}/preview`, owner.headers, { png: PNG.toString("base64") }), params(site.slug))).status).toBe(200);
    await flushThumbnailsForTests();
    expect(requests).toHaveLength(0);
    expect(await readThumbnail(site.id)).toMatchObject({ contentType: "image/png" });
    expect((await PUT(put(`/api/v1/artifacts/${site.slug}/preview`, owner.headers, { png: Buffer.from("not a png").toString("base64") }), params(site.slug))).status).toBe(400);

    expect((await PUT(put(`/api/v1/artifacts/${site.slug}/preview`, owner.headers, { html: "<h1>Card</h1><script>alert(1)</script>" }), params(site.slug))).status).toBe(200);
    await flushThumbnailsForTests();
    expect(requests.at(-1)?.path).toBe("/forms/chromium/screenshot/html");
    expect(requests.at(-1)?.html).toContain("<h1>Card</h1>");
    expect(requests.at(-1)?.html).not.toContain("alert(1)");
    expect(requests.at(-1)?.html).toContain("Content-Security-Policy");
    expect(requests.at(-1)?.html).toContain("default-src 'none'");

    requests = [];
    expect((await DELETE(new Request(`${origin}/api/v1/artifacts/${site.slug}/preview`, { method: "DELETE", headers: owner.headers }), params(site.slug))).status).toBe(200);
    await flushThumbnailsForTests();
    expect(requests.map((r) => r.path)).toEqual(["/forms/chromium/screenshot/url"]);
    expect((await readThumbnail(site.id))?.versionId).toMatch(/\.p3$/);
  });

  it("re-renders auto cards with a new address when the description, title or tags change", async () => {
    const owner = await actor();
    const { site, version } = await createSite({ mode: "paste", html: "<h1>Page</h1>" }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests, readThumbnail } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    const preview = await import("@/lib/application/site-preview");
    await preview.PUT(put(`/api/v1/artifacts/${site.slug}/preview`, owner.headers, { auto: true }), params(site.slug));
    await flushThumbnailsForTests();
    expect((await readThumbnail(site.id))?.versionId).toBe(`${version.id}.p1`);
    requests = [];
    const description = await import("@/lib/application/site-description");
    await description.PUT(put(`/api/v1/artifacts/${site.slug}/description`, owner.headers, { description: "Now with a summary" }), params(site.slug));
    await flushThumbnailsForTests();
    expect(requests.at(-1)?.html).toContain("Now with a summary");
    expect((await readThumbnail(site.id))?.versionId).toBe(`${version.id}.p2`);
    const tags = await import("@/lib/application/labels");
    await tags.PUT(put(`/api/v1/artifacts/${site.slug}/tags`, owner.headers, { tags: ["type:report"] }), params(site.slug));
    await flushThumbnailsForTests();
    expect((await readThumbnail(site.id))?.versionId).toBe(`${version.id}.p3`);
  });

  it("honors page mode over a tree's own preview file", async () => {
    const owner = await actor();
    const { site } = await createSite({ mode: "folder", files: [{ relpath: "index.html", bytes: Buffer.from("<h1>App</h1>") }, { relpath: "preview.html", bytes: Buffer.from("<h1>Card</h1>") }] }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    expect(requests.at(-1)?.url).toMatch(/preview\.html$/);
    requests = [];
    const preview = await import("@/lib/application/site-preview");
    await preview.PUT(put(`/api/v1/artifacts/${site.slug}/preview`, owner.headers, { page: true }), params(site.slug));
    await flushThumbnailsForTests();
    expect(requests).toHaveLength(1);
    expect(requests[0].url).not.toMatch(/preview\.html$/);
    expect(requests[0].url).not.toContain("__artifact_frame");
  });

  it("builds an auto card from the title, description, tags and first heading", async () => {
    expect(firstHeading("<title>T</title><h1 class=x>Revenue <em>by</em> plan</h1>")).toBe("Revenue by plan");
    const card = autoCard({ title: "Q3 review", description: null, tags: ["project:cloud", "type:report", "churn"], heading: "Revenue by plan" });
    expect(card).toEqual({ headline: "Q3 review", summary: "Revenue by plan", facts: ["cloud", "churn"], kind: "report" });
    const html = renderCardHtml(card);
    expect(html).toContain("Q3 review");
    expect(html).not.toMatch(/https?:\/\//);
  });
});

it("keeps an explicit template out of the conventional capture and suppresses further preview prompts", async () => {
  const owner = await actor();
  const { site, version } = await createSite({ mode: "paste", html: "<h1>Hidden heading</h1>" }, { ownerId: owner.user.id });
  const { flushThumbnailsForTests } = await import("@/lib/thumbnails");
  await flushThumbnailsForTests();
  requests = [];
  const { PUT } = await import("@/lib/application/site-preview");
  const card = { template: "dashboard", headline: "Peak <day>", series: [4, 6, 2, 9, 5],
    colors: { paper: "#194d35", accent: "#ffdb57" }, edition: 19 };
  const save = (value: unknown) => PUT(put("/preview", owner.headers, { card: value }), params(site.slug));
  for (const bad of [{ ...card, template: "unknown" }, { ...card, image: "x" }, { ...card, series: [-2, 3] },
    { ...card, colors: { paper: "red", accent: "#ffdb57" } }, { ...card, series: Array(49).fill(1) }, { ...card, template: "recipe" }, { template: "todo", done: 2, facts: ["One"] }]) {
    expect((await save(bad)).status).toBe(400);
  }
  expect(await (await save(card)).json()).toMatchObject({ source: "card", card, revision: 1, coverVersionId: version.id });
  await flushThumbnailsForTests();
  expect(requests.map(r => r.path)).toEqual(["/forms/chromium/screenshot/url"]);
  expect(requests[0].url).toContain("__artifact_frame");
  const { publicationPreview } = await import("@/lib/application/publication-preview");
  expect(await publicationPreview({ slug: site.slug, versionId: version.id })).toBeUndefined();
  const { readFeed } = await import("../apps/api/src/directory");
  const feed = async () => (await (await readFeed(new Request(origin + "/?controls=cards", { headers: owner.headers }))).json()).sites[0];
  expect(await feed()).toMatchObject({ illustration: card, thumbnailVersion: version.id + ".p1" });
  await editSite(site.slug, { content: "<h1>New page</h1>" }, testAudit());
  await flushThumbnailsForTests();
  expect((await feed()).thumbnailVersion).toBeTruthy();
  await rbacQuery("UPDATE sites SET official_version_id=$1 WHERE id=$2", [version.id, site.id]);
  const earlier = await feed();
  expect(earlier.thumbnailVersion).toBeUndefined();
  expect(earlier.illustration).toEqual(card);
  // If rendering a replacement fails, the old capture stays on disk.
  await rbacQuery("UPDATE sites SET official_version_id=NULL WHERE id=$1", [site.id]);
  await rbacQuery("UPDATE site_thumbnails SET version_id=$1 WHERE site_id=$2", [version.id, site.id]);
  const latest = await feed();
  expect(latest.status.recommended.basis).toBe("latest");
  expect(latest.thumbnailVersion).toBeUndefined();
});

it("projects an authored cover only on the matching readable feed version without a renderer", async () => {
  const { readFeed } = await import("../apps/api/src/directory");
  const { PUT } = await import("@/lib/application/site-preview");
  const url = process.env.RESLOPE_GOTENBERG_URL;
  delete process.env.RESLOPE_GOTENBERG_URL;
  try {
    const owner = await actor();
    const { site, version } = await createSite({ mode: "paste", html: "<h1>Secrets</h1>" }, { ownerId: owner.user.id });
    const card = { template: "report", facts: ["84%"] };
    const feed = async () => (await (await readFeed(new Request(origin + "/?controls=cards", { headers: owner.headers }))).json()).sites[0];
    await PUT(put("/preview", owner.headers, { card }), params(site.slug));
    expect(await feed()).toMatchObject({ illustration: card });
    expect(JSON.stringify(await feed())).not.toContain("Secrets</h1>");
    const { GET } = await import("@/lib/application/site-preview");
    const inspect = async () => (await GET(new Request(origin + "/preview", { headers: owner.headers }), params(site.slug))).json();
    expect(await inspect()).toMatchObject({ card, coverVersionId: version.id });
    await editSite(site.slug, { content: "<h1>Updated</h1>" }, testAudit());
    expect(await inspect()).not.toHaveProperty("coverVersionId");
    expect((await feed()).illustration).toBeUndefined();
    await PUT(put("/preview", owner.headers, { card }), params(site.slug));
    await rbacQuery("UPDATE sites SET official_version_id=$1 WHERE id=$2", [version.id, site.id]);
    expect((await feed()).illustration).toBeUndefined();
    await rbacQuery("UPDATE sites SET official_version_id=NULL, taken_down_at=1 WHERE id=$1", [site.id]);
    expect((await feed())?.illustration).toBeUndefined();
  } finally {
    process.env.RESLOPE_GOTENBERG_URL = url;
  }
});

it("lets only a preview editor verify an embedded image without handing out the original", async () => {
  const { GET, PUT } = await import("@/lib/application/site-preview");
  const { flushThumbnailsForTests } = await import("@/lib/thumbnails");
  const owner = await actor();
  const { site } = await createSite({ mode: "paste", html: "<h1>Tides</h1>" }, { ownerId: owner.user.id });
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [site.id]);
  const read = (headers?: Record<string, string>) => GET(new Request(origin + "/preview", { headers }), params(site.slug));
  const card = { headline: "Tides" };
  expect((await PUT(put("/preview", owner.headers, { card: { ...card, image: PNG.toString("base64") } }), params(site.slug))).status).toBe(200);
  await flushThumbnailsForTests();
  const response = await read(owner.headers);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const editor = await response.json();
  expect(editor.card).toEqual(card);
  expect(editor.cardImageSha256).toBe(createHash("sha256").update(PNG).digest("hex"));
  const reader = await (await read()).json();
  expect(reader.card).toEqual(card);
  expect(reader).not.toHaveProperty("cardImageSha256");
  expect((await PUT(put("/preview", owner.headers, { card }), params(site.slug))).status).toBe(200);
  await flushThumbnailsForTests();
  expect(await (await read(owner.headers)).json()).toHaveProperty("cardImageSha256", null);
});

it("guards both editor writes when the recommended version changes after opening the editor", async () => {
  const owner = await actor();
  const { site, version } = await createSite({ mode: "paste", html: "<h1>First</h1>" }, { ownerId: owner.user.id });
  const { PUT, DELETE } = await import("@/lib/application/site-preview");
  const { getSitePreview } = await import("@/lib/site-preview");
  const { flushThumbnailsForTests } = await import("@/lib/thumbnails");
  await flushThumbnailsForTests();
  const draft = { card: { template: "research", artwork: "reef" } };
  expect((await PUT(put("/preview", owner.headers, draft), params(site.slug))).status).toBe(200);
  await flushThumbnailsForTests();
  await editSite(site.slug, { content: "<h1>New</h1>" }, testAudit());
  await flushThumbnailsForTests();
  const [row] = await rbacQuery("SELECT current_version_id FROM sites WHERE id=$1", [site.id]);
  const latest = String(row.current_version_id);
  expect(latest).not.toBe(version.id);
  const old = await getSitePreview(site.id);
  expect(old?.coverVersionId).toBe(version.id);
  const path = "/preview?expected_version=" + latest + "&expected_preview_revision=" + old!.revision + "&expected_recommendation=" + latest;
  for (const [official, state, isDraft] of [[version.id, "active", false], [null, "retired", false], [null, "active", true]] as const) {
    await rbacQuery(`UPDATE sites SET official_version_id=$1, lifecycle_state=$2, draft=${isDraft ? "TRUE" : "FALSE"} WHERE id=$3`, [official, state, site.id]);
    expect((await PUT(put(path, owner.headers, draft), params(site.slug))).status).toBe(409);
    expect((await DELETE(new Request(origin + path, { method: "DELETE", headers: owner.headers }), params(site.slug))).status).toBe(409);
    expect(await getSitePreview(site.id)).toEqual(old);
  }
  await rbacQuery("UPDATE sites SET draft=FALSE, official_version_id=$1 WHERE id=$2", [latest, site.id]);
  expect((await PUT(put(path, owner.headers, draft), params(site.slug))).status).toBe(200);
  await flushThumbnailsForTests();
  expect((await getSitePreview(site.id))?.coverVersionId).toBe(latest);
});
