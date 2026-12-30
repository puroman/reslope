import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDbForTests, rbacQuery, siteDataTransaction } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { purgeDeletedSite, softDeleteSite } from "@/lib/db-sites";
import { createId } from "@/lib/metadata-model";
import { readSiteDataPointer } from "@/lib/site-data-pointer";
import { createSite, editSite } from "@/lib/sites";
import { testAudit } from "./helpers";
import { mintSession } from "@/lib/session";
import { previewRoutes } from "../apps/api/src/http/preview-routes";
import { ArtifactDataStore, getDataStore } from "@/lib/data/store";
import { opaqueViewerId } from "@/lib/data/levels";
import { mintScopedPreviewKey } from "@/lib/preview-key";
import { pruneDataSnapshots } from "@/lib/data/retention";
import { getThumbnails, getGenerations, getCleanup } from "@/lib/storage";
import { isolatePostgres } from "./fixtures/isolated-postgres";

isolatePostgres();

const IMAGE = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);
let server: Server;
let requests: { path: string; url: string; wait: string }[] = [];
let image = IMAGE;
let failNext = 0;
beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = await new Response(req as unknown as ReadableStream, { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData().catch(() => null);
    requests.push({ path: req.url ?? "", url: String(body?.get("url") ?? ""), wait: String(body?.get("waitForExpression") ?? "") });
    if (failNext > 0) { failNext--; res.writeHead(503).end("busy"); return; }
    res.writeHead(200, { "content-type": "image/webp" }).end(Buffer.from(image));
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
afterEach(async () => { requests = []; failNext = 0; image = IMAGE; vi.unstubAllEnvs(); await closeDbForTests(); });

const origin = "https://artifacts.test";
async function actor() {
  const user = await upsertUser({ authProvider: "test", providerSubject: createId("user"), email: createId("mail") + "@test.example", emailVerified: true });
  const { cookie } = await mintSession(new Request(origin), user.id);
  return { user, headers: { origin, cookie: cookie.split(";")[0] } };
}
const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe("cached thumbnails", () => {
  it("renders a private page through a renderer key, stores it once per site and serves it to readers only", async () => {
    const owner = await actor(), stranger = await actor();
    const { site, version } = await createSite({ mode: "paste", html: "<h1>Private chart</h1>" }, { ownerId: owner.user.id });
    await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
    const { flushThumbnailsForTests, readThumbnail } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();

    expect(requests).toHaveLength(1);
    expect(requests[0].path).toBe("/forms/chromium/screenshot/url");
    expect(requests[0].url).toMatch(new RegExp(`^https://artifacts\\.test/api/preview/${site.slug}~[^/]+/\\?__artifact_frame=1$`));
    expect(requests[0].wait).toBe("window.__artifactFramed === true");
    const { GET: preview } = await import("@/lib/application/preview-file");
    const segment = new URL(requests[0].url).pathname.split("/")[3];
    const opened = await preview(new Request(requests[0].url), { params: Promise.resolve({ slug: segment }) });
    expect(opened.status).toBe(200);
    const framedPage = await opened.text();
    expect(framedPage).toContain("Private chart");
    expect(framedPage).toContain("<script data-artifact-frame>");
    const plain = await preview(new Request(requests[0].url.replace(/\?.*$/, "")), { params: Promise.resolve({ slug: segment }) });
    expect(await plain.text()).not.toContain("data-artifact-frame");

    const stored = await readThumbnail(site.id);
    expect(stored).toMatchObject({ contentType: "image/webp", versionId: version.id });
    expect([...stored!.bytes]).toEqual([...IMAGE]);

    const { GET } = await import("@/lib/application/thumbnail");
    const mine = await GET(new Request(`${origin}/api/thumbnails/${site.slug}?v=${version.id}`, { headers: owner.headers }), params(site.slug));
    expect(mine.status).toBe(200);
    const exact = async (v: string) => GET(new Request(origin + "/api/thumbnails/" + site.slug + "?v=" + v + "&exact=1", { headers: owner.headers }), params(site.slug));
    const match = await exact(version.id);
    expect(match.status).toBe(200);
    const gone = await exact(version.id + ".p1");
    expect(gone.status).toBe(404);
    expect(gone.headers.get("cache-control")).toBe("no-store");
    // The same version URL can be reopened in this browser by a different account.
    for (const result of [mine, match]) {
      expect(result.headers.get("cache-control")).toBe("private, no-cache");
      expect(result.headers.get("vary")).toBe("Cookie, Authorization, X-Artifact-Share");
    }
    expect(mine.headers.get("x-thumbnail-version")).toBe(version.id);
    expect([...new Uint8Array(await mine.arrayBuffer())]).toEqual([...IMAGE]);
    expect((await GET(new Request(`${origin}/api/thumbnails/${site.slug}`, { headers: stranger.headers }), params(site.slug))).status).toBe(404);

    const { readDirectory } = await import("@/lib/browse-service");
    const { parseDirectoryQuery } = await import("@/lib/directory-query");
    const page = await readDirectory({ userId: owner.user.id }, parseDirectoryQuery(new URLSearchParams(), "owned"));
    expect(page.sites.find((s) => s.slug === site.slug)?.thumbnailVersion).toBe(version.id);
  });

  it("keeps the last good image when a newer version fails, and stops retrying after three attempts", async () => {
    const owner = await actor();
    const { site, version } = await createSite({ mode: "paste", html: "<h1>One</h1>" }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests, readThumbnail, renderThumbnail, backfillThumbnails } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    failNext = 10;
    const edited = await editSite(site.slug, { content: "<h1>Two</h1>" }, testAudit());
    if (!edited || !("version" in edited)) throw new Error("edit did not create a version");
    const next = edited.version.id;
    await flushThumbnailsForTests();
    expect((await readThumbnail(site.id))?.versionId).toBe(version.id);
    expect(await renderThumbnail(site.id, next)).toBe("failed");
    expect(await renderThumbnail(site.id, next)).toBe("failed");
    const [row] = await rbacQuery("SELECT status, version_id, failed_version_id, attempts FROM site_thumbnails WHERE site_id=$1", [site.id]);
    expect(row).toMatchObject({ status: "ready", version_id: version.id, failed_version_id: next, attempts: 3 });
    requests = [];
    await backfillThumbnails({ limit: 10 });
    expect(requests.some((r) => r.url.includes(site.slug))).toBe(false);
  });

  it("uses an agent's preview.png as is and screenshots preview.html instead of the entry", async () => {
    const owner = await actor();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]);
    const { site: withImage } = await createSite({ mode: "folder", files: [
      { relpath: "index.html", bytes: Buffer.from("<h1>App</h1>") },
      { relpath: "preview.png", bytes: Buffer.from(png) },
    ] }, { ownerId: owner.user.id });
    const { site: withPage } = await createSite({ mode: "folder", files: [
      { relpath: "index.html", bytes: Buffer.from("<h1>App</h1>") },
      { relpath: "preview.html", bytes: Buffer.from("<h1>Preview</h1>") },
    ] }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests, readThumbnail } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    const image = await readThumbnail(withImage.id);
    expect(image?.contentType).toBe("image/png");
    expect([...image!.bytes]).toEqual([...png]);
    expect(requests.map((r) => r.url)).toEqual([expect.stringMatching(new RegExp(`/api/preview/${withPage.slug}~[^/]+/preview\\.html$`))]);
  });

  it("lists the cached image in every summary list, and a feed with a missing image catches up", async () => {
    const owner = await actor();
    const { site, version } = await createSite({ mode: "paste", html: "<h1>Listed</h1>" }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests, catchUpThumbnails, __resetThumbnailCatchUpForTests } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    const { listSiteSummaries } = await import("@/lib/db-sites");
    expect((await listSiteSummaries({ userId: owner.user.id })).find((s) => s.slug === site.slug)?.thumbnailVersion).toBe(version.id);

    await rbacQuery("DELETE FROM site_thumbnails WHERE site_id=$1", [site.id]);
    requests = [];
    __resetThumbnailCatchUpForTests();
    const { readDirectory } = await import("@/lib/browse-service");
    const { parseDirectoryQuery } = await import("@/lib/directory-query");
    const page = await readDirectory({ userId: owner.user.id }, parseDirectoryQuery(new URLSearchParams(), "owned"));
    expect(page.sites.find((s) => s.slug === site.slug)?.thumbnailVersion).toBeUndefined();
    await flushThumbnailsForTests();
    expect(requests.some((r) => r.url.includes(site.slug))).toBe(true);
    const [row] = await rbacQuery("SELECT version_id, status FROM site_thumbnails WHERE site_id=$1", [site.id]);
    expect(row).toMatchObject({ version_id: version.id, status: "ready" });
    requests = [];
    await rbacQuery("DELETE FROM site_thumbnails WHERE site_id=$1", [site.id]);
    catchUpThumbnails();
    await flushThumbnailsForTests();
    expect(requests).toHaveLength(0);
  });

  it("frames the page for an auto card, and keeps the card only when the page renders blank", async () => {
    const owner = await actor();
    const { site } = await createSite({ mode: "paste", html: "<h1>Chart page</h1>" }, { ownerId: owner.user.id });
    const { putSitePreview } = await import("@/lib/site-preview");
    const { flushThumbnailsForTests, readThumbnail, scheduleThumbnailForSite } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    requests = [];
    image = new Uint8Array(8192).fill(7); // a page with content
    await putSitePreview(site.id, { auto: true }, owner.user.id);
    await scheduleThumbnailForSite(site.id);
    await flushThumbnailsForTests();
    expect(requests.map((r) => r.path)).toEqual(["/forms/chromium/screenshot/url"]);
    expect(requests[0].url).toContain("__artifact_frame=1");
    expect((await readThumbnail(site.id))?.bytes.byteLength).toBe(8192);

    requests = [];
    image = IMAGE; // a blank page
    await putSitePreview(site.id, { auto: true }, owner.user.id);
    await scheduleThumbnailForSite(site.id);
    await flushThumbnailsForTests();
    expect(requests.map((r) => r.path)).toEqual(["/forms/chromium/screenshot/url", "/forms/chromium/screenshot/html"]);
  });

  it("takes the plain first screen when the framed render fails", async () => {
    const owner = await actor();
    failNext = 1;
    const { site } = await createSite({ mode: "paste", html: "<meta http-equiv=refresh content='0;url=next.html'>" }, { ownerId: owner.user.id });
    const { flushThumbnailsForTests, readThumbnail } = await import("@/lib/thumbnails");
    await flushThumbnailsForTests();
    expect(requests.map((r) => r.url.replace(/^.*~[^/]+\//, ""))).toEqual([`?__artifact_frame=1`, ""]);
    expect(requests[1].wait).toBe("");
    expect(await readThumbnail(site.id)).not.toBeNull();
  });

  it("does nothing without Gotenberg", async () => {
    const saved = process.env.RESLOPE_GOTENBERG_URL;
    delete process.env.RESLOPE_GOTENBERG_URL;
    try {
      const owner = await actor();
      const { site } = await createSite({ mode: "paste", html: "<h1>Off</h1>" }, { ownerId: owner.user.id });
      const { flushThumbnailsForTests, readThumbnail, backfillThumbnails } = await import("@/lib/thumbnails");
      await flushThumbnailsForTests();
      expect(await backfillThumbnails({ siteId: site.id })).toEqual({ rendered: 0, failed: 0 });
      expect(await readThumbnail(site.id)).toBeNull();
      expect(requests).toHaveLength(0);
    } finally {
      process.env.RESLOPE_GOTENBERG_URL = saved;
    }
  });
});

it("limits renderer reads and refuses stale or mismatched data images", async () => {
  const owner = await actor();
  const { site, version } = await createSite({
    mode: "paste", html: "<h1>Data chart</h1>",
    capabilities: { db: { rules: [
      { path: "rows/admin", read: "admin" },
      { path: "personal/{self}", read: "self" },
    ] }, user: { scopes: ["profile"] } },
  }, { ownerId: owner.user.id });
  const { flushThumbnailsForTests, readThumbnail, renderThumbnail } = await import("@/lib/thumbnails");
  await flushThumbnailsForTests();

  await rbacQuery("UPDATE sites SET visibility='private' WHERE id=$1", [site.id]);
  const viewer = await opaqueViewerId(site.tenantId, owner.user.id);
  const privatePath = `data/users/${viewer}/settings`;
  const selfPath = `personal/${viewer}`;
  await getDataStore().write(site.id, {
    updatedBy: viewer, requireVersion: false, writes: ["rows/visible", "rows/admin", selfPath, privatePath]
      .map(path => ({ action: "set", path, data: { label: path } })),
  });
  expect(await renderThumbnail(site.id, version.id)).toBe("ready");
  const capture = requests.at(-1)!.url;
  expect(new URL(capture).pathname).toContain("/api/thumbnail-render/");
  const app = previewRoutes("");
  const read = (body: unknown, url = capture) => app.request(url, {
    method: "POST", headers: owner.headers, body: JSON.stringify(body),
  });
  const listed = await read({ action: "list", path: "rows" });
  const { documents, code } = await listed.json();
  expect(listed.status, code).toBe(200);
  expect(documents.map(({ path }: { path: string }) => path)).toEqual(["rows/visible"]);
  expect(documents[0]).not.toHaveProperty("updated_by");
  for (const path of ["rows/admin", selfPath, privatePath]) {
    expect(await (await read({ action: "get", path })).json()).toBeNull();
  }
  for (const operation of [
    { action: "get", path: "rows/admin", as_level: "admin" },
    { action: "get", path: "rows/visible", version_id: version.id },
    { action: "set", path: "rows/visible", data: { label: "write" } },
    { action: "profiles", ids: [viewer] },
  ]) {
    expect((await read(operation)).status).toBe(400);
  }
  const regularKey = await mintScopedPreviewKey(site, {
    versionId: version.id, shareId: null, userId: null, anonOwnerHash: null, fingerprint: "test",
  });
  expect((await read({ action: "get", path: "rows/visible" },
    `${origin}/api/thumbnail-render/${site.slug}~${regularKey}`)).status).toBe(404);
  const other = await createSite({ mode: "paste", html: "Other", capabilities: { db: {} } });
  expect((await read({ action: "get", path: "rows/visible" }, capture.replace(site.slug, other.site.slug))).status).toBe(404);
  await flushThumbnailsForTests();

  const imageUrl = `${origin}/api/thumbnails/${site.slug}?v=${version.id}`;
  expect((await app.request(imageUrl)).status).toBe(404);
  const mine = await app.request(imageUrl, { headers: owner.headers });
  expect(mine.status).toBe(200);
  expect(mine.headers.get("cache-control")).toBe("private, no-store");
  expect(await readThumbnail(site.id)).toMatchObject({ dataCapture: true });
  await rbacQuery("UPDATE sites SET taken_down_at=$1 WHERE id=$2", [Date.now(), site.id]);
  expect((await read({ action: "get", path: "rows/visible" })).status).toBe(404);
  expect(await readThumbnail(site.id)).toBeNull();
  await rbacQuery("UPDATE sites SET taken_down_at=NULL WHERE id=$1", [site.id]);
  await getThumbnails().writeThumbnail(site.id, Buffer.from("stale capture bytes"), "image/webp", true);
  expect(await readThumbnail(site.id)).toBeNull();

  failNext = 2;
  const edited = await editSite(site.slug, { content: "<h1>Tightened</h1>", capabilities: {
    db: { rules: [{ path: "rows", read: "admin" }] },
  } }, testAudit());
  if (!edited || !("version" in edited)) throw new Error("edit did not create a version");
  await flushThumbnailsForTests();
  vi.stubEnv("RESLOPE_GOTENBERG_URL", "");
  await getThumbnails().writeThumbnail(site.id, IMAGE, "image/webp", true);
  expect((await app.request(imageUrl, { headers: owner.headers })).status).toBe(404);
  expect((await read({ action: "get", path: "rows/visible" })).status).toBe(404);
  expect((await app.request(new URL(capture).origin + new URL(capture).pathname.replace("thumbnail-render", "preview") + "/")).status).toBe(404);
});

it("invalidates committed data images without notification and cleans replaced or purged slots", async ({ onTestFinished }) => {
  vi.stubEnv("RESLOPE_DATA_KEEP_GENERATIONS", "1");
  const store = new ArtifactDataStore({ onCommit() {} });
  onTestFinished(() => store.clearCache());
  const { site, version } = await createSite({
    mode: "paste", html: "<h1>Data chart</h1>", capabilities: { db: {} },
  });
  const { backfillThumbnails, flushThumbnailsForTests, readThumbnail } = await import("@/lib/thumbnails");
  await flushThumbnailsForTests();
  const storage = getThumbnails();
  const url = `${origin}/api/thumbnails/${site.slug}?v=${version.id}`;
  const app = previewRoutes("");
  expect((await app.request(url)).status).toBe(200); // committed empty state

  const set = (value: number) => store.write(site.id, { writes: [{ action: "set", path: "docs/one", data: { value } }] });
  await set(1);
  const converter = process.env.RESLOPE_GOTENBERG_URL;
  vi.stubEnv("RESLOPE_GOTENBERG_URL", "");
  expect(await readThumbnail(site.id)).toBeNull(); // no notification or cleanup has run
  expect((await app.request(url)).status).toBe(404);
  vi.stubEnv("RESLOPE_GOTENBERG_URL", converter);
  const first = (await readSiteDataPointer(rbacQuery, site.id))!;
  await storage.writeThumbnail(site.id, IMAGE, "image/webp"); // obsolete static slot
  expect(await backfillThumbnails({ siteId: site.id })).toEqual({ rendered: 1, failed: 0 });
  await expect(storage.readThumbnail(site.id)).rejects.toThrow();

  await set(2);
  expect(await readThumbnail(site.id)).toBeNull();
  expect(await backfillThumbnails({ siteId: site.id })).toEqual({ rendered: 1, failed: 0 });
  const future = Date.now() + 32 * 86_400_000;
  expect(await pruneDataSnapshots(site.id, { now: future })).toBe(1);
  expect(await getGenerations().readDataGeneration(site.id, first.objectKey)).toBeNull();
  expect(await readThumbnail(site.id)).toMatchObject({ dataCapture: true });

  await store.write(site.id, { writes: [{ action: "delete", path: "docs/one" }] });
  expect(await readThumbnail(site.id)).toBeNull();
  expect(await pruneDataSnapshots(site.id, { now: future })).toBe(1);
  await expect(storage.readThumbnail(site.id, true)).rejects.toThrow();
  failNext = 2;
  expect(await backfillThumbnails({ siteId: site.id })).toEqual({ rendered: 0, failed: 1 });
  expect(await readThumbnail(site.id)).toBeNull();

  const initialEpoch = "0:";
  await siteDataTransaction(site.id, q => q("DELETE FROM site_data WHERE site_id=$1", [site.id]));
  await storage.writeThumbnail(site.id, IMAGE, "image/webp", true);
  await rbacQuery("UPDATE site_thumbnails SET data_snapshot=$2 WHERE site_id=$1", [site.id, initialEpoch]);
  expect(await readThumbnail(site.id)).toBeNull();
  expect(await backfillThumbnails({ siteId: site.id })).toEqual({ rendered: 1, failed: 0 });
  expect((await readThumbnail(site.id))?.dataSnapshot).toBe("1:");

  await softDeleteSite(site.id);
  expect(await readThumbnail(site.id)).toBeNull();
  await storage.writeThumbnail(site.id, IMAGE, "image/webp");
  expect(await purgeDeletedSite(site.id, future, future, () => getCleanup().removeSite(site.id))).toBe(true);
  await expect(storage.readThumbnail(site.id)).rejects.toThrow();
  await expect(storage.readThumbnail(site.id, true)).rejects.toThrow();
});

it("drops the previous preview from the catalog and exact URLs even when the content has not changed", async () => {
  const { readFeed } = await import("../apps/api/src/directory");
  const { listSiteSummaries } = await import("@/lib/db-sites");
  const { GET } = await import("@/lib/application/thumbnail");
  const { flushThumbnailsForTests } = await import("@/lib/thumbnails");
  const { PUT } = await import("@/lib/application/site-preview");
  const owner = await actor();
  const { site, version } = await createSite({ mode: "paste", html: "<h1>Report</h1>" }, { ownerId: owner.user.id });
  await rbacQuery("UPDATE sites SET visibility='public' WHERE id=$1", [site.id]);
  await flushThumbnailsForTests();
  const feed = async () => (await (await readFeed(new Request(origin + "/?controls=cards", { headers: owner.headers }))).json()).sites[0];
  const anonymous = async () => (await listSiteSummaries()).find(each => each.slug === site.slug);
  const exact = () => GET(new Request(origin + "/api/thumbnails/" + site.slug + "?v=" + version.id + "&exact=1", { headers: owner.headers }), params(site.slug));
  expect(await feed()).toMatchObject({ thumbnailVersion: version.id });
  expect(await anonymous()).toMatchObject({ thumbnailVersion: version.id });
  expect((await exact()).status).toBe(200);
  failNext = 10;
  const changed = await PUT(new Request(origin + "/preview", {
    method: "PUT", headers: { ...owner.headers, "content-type": "application/json" },
    body: JSON.stringify({ card: { template: "report", facts: ["4%"] } }),
  }), params(site.slug));
  expect(changed.status).toBe(200);
  await flushThumbnailsForTests();
  expect((await feed()).thumbnailVersion).toBeUndefined();
  expect(await anonymous()).toBeDefined();
  expect((await anonymous())?.thumbnailVersion).toBeUndefined();
  expect((await exact()).status).toBe(404);
});

it("never serves replacement bytes under an old exact key while a capture is being replaced", async () => {
  const { GET } = await import("@/lib/application/thumbnail");
  const { flushThumbnailsForTests } = await import("@/lib/thumbnails");
  const owner = await actor();
  const { site, version } = await createSite({ mode: "paste", html: "<h1>One</h1>" }, { ownerId: owner.user.id });
  await flushThumbnailsForTests();
  const storage = getThumbnails(), read = storage.readThumbnail.bind(storage);
  let reading!: () => void, resume!: () => void;
  const entered = new Promise<void>(resolve => { reading = resolve; });
  const barrier = new Promise<void>(resolve => { resume = resolve; });
  const spy = vi.spyOn(storage, "readThumbnail").mockImplementationOnce(async (...args) => {
    reading();
    await barrier;
    return read(...args);
  });
  try {
    const pending = GET(new Request(origin + "/api/thumbnails/" + site.slug + "?v=" + version.id + "&exact=1", { headers: owner.headers }), params(site.slug));
    await entered;
    image = new Uint8Array(8192).fill(9);
    // Start outside the reader's transaction. A serialized writer will wait for the reader.
    const replace = editSite(site.slug, { content: "<h1>Two</h1>" }, testAudit()).then(() => flushThumbnailsForTests());
    await Promise.race([replace, new Promise(resolve => setTimeout(resolve, 200))]);
    resume();
    const response = await pending;
    await replace;
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(IMAGE))).toBe(true);
    expect(Buffer.from(await read(site.id)).equals(Buffer.from(image))).toBe(true);
  } finally {
    resume();
    spy.mockRestore();
  }
});
