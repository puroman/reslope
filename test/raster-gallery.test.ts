import { expect, it } from "vitest";
import { prepareRasterGallery } from "@/lib/raster-gallery";
import { rasterMediaType } from "@reslope/contracts/raster-image";

it("prepares mixed-format local images and preserves native responsive and external images", () => {
  const files = ["one.PNG", "two.jpg", "three.jpeg", "four.gif", "five.webp", "six.avif", "seven.ico"];
  const html = files.map(file => '<img src="' + file + '">').join("") +
    '<img src="vector.svg"><img src="https://elsewhere.test/a.png"><picture><img src="one.PNG"></picture><img srcset="b.png" src="a.png">';
  const result = prepareRasterGallery(html, "/api/preview/example~grant/", "/api/preview/example~grant/");
  for (const file of files) expect(result).toContain('data-artifact-raster="' + file + '"');
  expect(result).toContain(html.slice(html.indexOf('<img src="vector.svg">')));
  expect(files.map(rasterMediaType)).toEqual(["image/png", "image/jpeg", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/x-icon"]);
});

it("rechecks the grant's browser session before revalidating the stored bytes", async () => {
  const { upsertUser } = await import("@/lib/db-accounts");
  const { createSite } = await import("@/lib/sites");
  const { mintSession } = await import("@/lib/session");
  const { mintScopedPreviewKey } = await import("@/lib/preview-key");
  const { GET } = await import("@/lib/application/preview-file");
  const { folderFiles } = await import("./helpers");
  const user = await upsertUser({ authProvider: "test", providerSubject: "raster-owner", email: "raster@example.test", emailVerified: true });
  const { site, version } = await createSite({ mode: "folder", files: folderFiles({ "index.html": "Gallery", "a.webp": "image bytes" }) }, { ownerId: user.id });
  const url = "https://gallery.test/api/preview/" + site.slug + "/a.webp?__artifact_raster=1";
  const session = await mintSession(new Request(url), user.id);
  const key = await mintScopedPreviewKey(site, { userId: user.id, sessionId: session.session.id, versionId: version.id, shareId: null, anonOwnerHash: null, fingerprint: "" });
  const read = (cookie: string, etag = "") => GET(new Request(url, { headers: {
    cookie: cookie.split(";")[0], "x-reslope-preview-key": key, "if-none-match": etag,
  } }), { params: Promise.resolve({ slug: site.slug, path: ["a.webp"] }) });
  const original = await read(session.cookie);
  expect(original.status).toBe(200);
  expect(original.headers.get("content-type")).toBe("image/webp");
  expect(original.headers.get("cache-control")).toContain("no-cache");
  const etag = original.headers.get("etag")!;
  expect(etag).toMatch(/^"[a-f0-9]{64}"$/);
  expect((await read(session.cookie, etag)).status).toBe(304);
  expect((await read("", etag)).status).toBe(404);
  const other = await mintSession(new Request(url), user.id);
  expect((await read(other.cookie, etag)).status).toBe(404);
});

it("keeps native image loading in a gallery with an authored CSP", () => {
  const html = '<meta http-equiv="Content-Security-Policy" content="script-src none"><img src="photo.png">';
  expect(prepareRasterGallery(html, "/gallery/", "/gallery/")).toBe(html);
});

it("prepares native video controls for deferred loading and cached local posters", () => {
  const html = '<video controls preload="metadata" poster="frame.jpg"><source src="movie.mp4"></video><video autoplay preload="auto" src="loop.mp4"></video>';
  const result = prepareRasterGallery(html, "/gallery/", "/gallery/");
  expect(result).toContain('preload="none" data-artifact-preload="metadata"');
  expect(result).toContain('data-artifact-poster="frame.jpg"');
  expect(result).toContain('<source src="movie.mp4">');
  expect(result).toContain('<video autoplay preload="auto" src="loop.mp4">');
});

it("enables the loader before an authored script can construct a gallery", () => {
  const page = '<script>const image = new Image(); image.src = "photo.jpeg";</script>';
  let calls = 0;
  const prepare = (html: string) => prepareRasterGallery(html, "/gallery/", "/gallery/", () => { calls++; });
  expect(prepare(page)).toBe(page);
  expect(calls).toBe(1);
  prepare('<meta http-equiv="Content-Security-Policy" content="script-src none">' + page);
  prepare("<p>No media</p>");
  expect(calls).toBe(1);
});
