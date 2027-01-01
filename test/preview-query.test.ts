import { describe, expect, it } from "vitest";
import { PREVIEW_KEY_TTL_MS } from "@/lib/preview-key";
import { createShare } from "@/lib/db-shares";
import { createId } from "@/lib/metadata-model";
import { createSite, editSite } from "@/lib/sites";
import type { Site } from "@/lib/types";
import { previewTarget } from "@reslope/ui/comments/anchored-workspace";
import { revokeShare, updateSiteVisibility } from "./fixtures/stored";
import { committed, folderFiles, testAudit } from "./helpers";
import { hash, issue, keyed, origin, preview } from "./preview-fixture";

const stylesheet = "main { color: red; }";
const pdf = "%PDF-1.4 fixture";
const firstPage = "<body>Gallery</body>";

async function exhibition(visibility?: "public" | "private") {
  const files = folderFiles({
    "index.html": `<html><head><link rel="stylesheet" href="./styles.css?v=20260806-01"></head>${firstPage}</html>`,
    "styles.css": stylesheet,
    "app.js": "window.opening = true",
    "data.json": '{"room":7}',
    "nested/font.woff2": "type",
    "image.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
    "clip.mp4": "0123456789",
  });
  const { site } = await createSite({ mode: "folder", files }, {});
  if (visibility) await updateSiteVisibility(site.id, visibility);
  return site;
}

async function invitation(site: Site) {
  const token = createId("token");
  const link = await createShare({
    id: createId("share"), siteId: site.id, tokenHash: hash(token), mode: "view", policy: "public",
    versionId: site.currentVersionId, label: null, passcodeHash: null, expiresAt: null, createdBy: null, createdAnonId: null,
  });
  return { token, id: link.id };
}

const editor = (site: Site) => ({ "x-edit-token": site.editToken });
const queryFor = (site: Site, path: string, token?: string) =>
  new URL(previewTarget(site.slug, site.currentVersionId, path, token), origin).search;
async function change(site: Site, path: string, content: string) {
  return committed(await editSite(site.slug, { path, content }, testAudit())).version.id;
}

describe.each(["public", "private"] as const)("Ordinary asset queries on a %s page", visibility => {
  it("keeps cache parameters and application fields out of resource selection", async () => {
    const site = await exhibition(visibility);
    const segment = visibility === "private" ? await keyed(site) : site.slug;
    const formats = {
      "styles.css": "text/css", "app.js": "javascript", "data.json": "application/json",
      "nested/font.woff2": "font/woff2", "image.svg": "image/svg+xml", "index.html": "text/html",
    };
    for (const [path, mime] of Object.entries(formats)) {
      const response = await preview(segment, path, "v=20260806-01&share=asset&t=timestamp&comment-image=1");
      expect(response.status, path).toBe(200);
      expect(response.headers.get("location"), path).toBeNull();
      expect(response.headers.get("content-type"), path).toContain(mime);
    }
    const excerpt = await preview(segment, "clip.mp4", "v=cache", { range: "bytes=2-4" });
    expect(excerpt.status).toBe(206);
    expect(await excerpt.text()).toBe("234");
  });
});

describe("Choosing the version", () => {
  it("uses the current stylesheet for both social sharing and a cache key that looks like an old version", async () => {
    const site = await exhibition();
    const social = await preview(site.slug, "styles.css", "share=social&t=123");
    expect(social.status).toBe(200);
    expect(await social.text()).toBe(stylesheet);
    const current = "main { color: blue; }";
    await change(site, "styles.css", current);
    expect(await (await preview(site.slug, "styles.css", "v=" + site.currentVersionId)).text()).toBe(current);
    const old = await preview(site.slug, "", "v=" + site.currentVersionId, editor(site));
    expect(old.status).toBe(200);
    expect(await old.text()).toContain("~v3.");
  });

  it.each(["styles.css", "", "nested/client-route"])("honours the version in the path for %j", async path => {
    const site = await exhibition();
    const first = await keyed(site);
    const next = await change(site, "styles.css", "main { color: blue; }");
    const response = await preview(first, path, `v=${next}&share=anything&__artifact_version=${next}&__artifact_share=anything`);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain(path === "styles.css" ? stylesheet : firstPage);
    if (path !== "styles.css") expect(body).toContain(`<base href="/api/preview/${first}/">`);
  });

  it.each([false, true])("uses the explicit entry version with a competing v field = %s", async conflict => {
    const site = await exhibition();
    const next = await change(site, "index.html", "<html><body>Closing night</body></html>");
    const chosen = queryFor(site, "") + (conflict ? "&v=" + next : "");
    const response = await preview(site.slug, "", chosen, editor(site));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(firstPage);
  });

  it.each([
    ["", "v=missing"],
    ["", "__artifact_version=missing"],
    ["styles.css", "__artifact_version=missing"],
  ])("refuses %j with %s", async (path, query) => {
    expect((await preview((await exhibition()).slug, path, query)).status).toBe(404);
  });

  it("refuses another site's version even for the editor", async () => {
    const site = await exhibition();
    const other = await exhibition();
    expect((await preview(site.slug, "", "__artifact_version=" + other.currentVersionId, editor(site))).status).toBe(404);
  });
});

describe("Trading a share for a preview path", () => {
  async function redirect(site: Site, path: string, query: string) {
    const response = await preview(site.slug, path, query);
    expect(response.status).toBe(307);
    const url = new URL(response.headers.get("location")!, origin);
    return { url, segment: url.pathname.split("/")[3] };
  }

  it("removes legacy entry controls but retains the theme", async () => {
    const site = await exhibition();
    const { token } = await invitation(site);
    const { url } = await redirect(site, "", `share=${token}&v=${site.currentVersionId}&t=secret&theme=dark`);
    expect([...url.searchParams]).toEqual([["theme", "dark"]]);
  });

  it("prefers a private entry's explicit share over a bad legacy one", async () => {
    const site = await exhibition("private");
    const { token } = await invitation(site);
    const { url, segment } = await redirect(site, "", queryFor(site, "", token) + "&share=legacy-invalid&theme=dark");
    expect(url.search).toBe("?theme=dark");
    expect(url.href).not.toContain(token);
    const page = await preview(segment, "", url.search);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(firstPage);
  });

  it.each([
    ["", "share", "%73hare"],
    ["index.html", "__artifact_share", "%5f%5fartifact_share"],
  ])("preserves exact application query bytes for %j", async (path, name, encoded) => {
    const site = await exhibition();
    const { token } = await invitation(site);
    const raw = "flag&text=hello%20world&plus=a+b&slash=%2f&repeat=1&repeat=2&?share=artifact";
    const { url } = await redirect(site, path, `${name}=${token}&${raw}&${encoded}=${token}`);
    expect(url.search).toBe("?" + raw);
  });

  async function sharedImage() {
    const site = await exhibition("private");
    const { token, id } = await invitation(site);
    const target = queryFor(site, "image.svg", token) + "&v=cache&theme=dark";
    return { site, token, id, ...await redirect(site, "image.svg", target) };
  }

  it("keeps the image viewer and cache fields but removes the token and version", async () => {
    const { url, segment, token } = await sharedImage();
    expect(url.href).not.toContain(token);
    expect(url.search).not.toContain("__artifact_version");
    expect(url.search).toBe("?v=cache&theme=dark&__artifact_image=1");
    const viewer = await preview(segment, "image.svg", url.search);
    expect(viewer.status).toBe(200);
    expect(viewer.headers.get("content-type")).toContain("text/html");
  });

  it("refuses the issued image path after revocation", async () => {
    const { id, segment, url } = await sharedImage();
    expect((await preview(segment, "image.svg", url.search)).status).toBe(200);
    await revokeShare(id);
    expect((await preview(segment, "image.svg", "v=cache")).status).toBe(404);
  });

  it("refuses to exchange the revoked share again at the root", async () => {
    const { site, id, token } = await sharedImage();
    await revokeShare(id);
    expect((await preview(site.slug, "", "share=" + token)).status).toBe(404);
  });
});

describe("Image and thumbnail views", () => {
  it("serves the SVG itself for comment-image and a page for the explicit image control", async () => {
    const { slug } = await exhibition();
    const image = await preview(slug, "image.svg", "comment-image=1");
    expect(image.headers.get("content-type")).toContain("image/svg+xml");
    expect(await image.text()).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const viewer = await preview(slug, "image.svg", "__artifact_image=1");
    expect(viewer.headers.get("content-type")).toContain("text/html");
  });

  it.each(["styles.css", "data.json", "index.html"])("leaves %s unchanged in image mode", async path => {
    const { slug } = await exhibition();
    const direct = await preview(slug, path);
    const image = await preview(slug, path, "__artifact_image=1");
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe(direct.headers.get("content-type"));
    expect(await image.text()).toBe(await direct.text());
  });

  it("removes scripts for a private thumbnail but leaves a page's own thumb parameter alone", async () => {
    const segment = await keyed(await exhibition("private"));
    const still = await preview(segment, "", "__artifact_thumb=1");
    expect(still.status).toBe(200);
    expect(await still.text()).not.toContain("<script");
    expect(await (await preview(segment, "index.html", "thumb=1")).text()).toContain("<script");
  });

  it("requires access to take a private thumbnail", async () => {
    const site = await exhibition("private");
    expect((await preview(site.slug, "", "__artifact_thumb=1")).status).toBe(404);
  });
});

describe("Private stylesheets", () => {
  it("does not accept an edit token in a resource query", async () => {
    const site = await exhibition("private");
    expect((await preview(site.slug, "styles.css", "v=cache&t=" + site.editToken)).status).toBe(404);
  });

  it.each(["expired", "foreign", "invalid"])("refuses a cache query with a %s key", async kind => {
    const site = await exhibition("private");
    let key = "invalid";
    if (kind === "expired") key = await issue(site, Date.now() - PREVIEW_KEY_TTL_MS - 1);
    if (kind === "foreign") key = await issue(await exhibition());
    const response = await preview(site.slug + "~" + key, "styles.css", "v=cache");
    expect(response.status).toBe(404);
  });
});

describe("A PDF linked from a web page", () => {
  const path = "docs/报告.pdf";
  const frame = { "sec-fetch-dest": "iframe" };

  async function programme() {
    const files = folderFiles({ "index.html": '<a href="docs/报告.pdf">Programme</a>', [path]: pdf });
    const { site } = await createSite({ mode: "folder", files }, {});
    return keyed(site);
  }

  it("opens the viewer in a sandboxed frame without same-origin access", async () => {
    const segment = await programme(), page = await preview(segment, path, "", frame);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain('src="docs/%E6%8A%A5%E5%91%8A.pdf?__artifact_inline=1"');
    const inline = await preview(segment, path, "?__artifact_inline=1", frame);
    expect(inline.headers.get("content-type")).toBe("application/pdf");
    expect(inline.headers.get("content-disposition")).toBeNull();
    expect(inline.headers.get("content-security-policy")).toContain("sandbox");
    expect(await inline.text()).toBe(pdf);
    const policy = page.headers.get("content-security-policy");
    expect(policy).toContain("sandbox");
    expect(policy).not.toContain("allow-same-origin");
  });

  it("returns the original file or the requested range outside navigation", async () => {
    const segment = await programme();
    const file = await preview(segment, path);
    expect(file.headers.get("content-type")).toBe("application/pdf");
    expect(file.headers.get("vary")).toContain("Sec-Fetch-Dest");
    expect(await file.text()).toBe(pdf);
    const part = await preview(segment, path, "", { range: "bytes=0-3" });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("%PDF");
  });

  it("downloads the bytes even when the browser would navigate", async () => {
    const file = await preview(await programme(), path, "__artifact_download=1", { "sec-fetch-dest": "document" });
    expect(file.headers.get("content-disposition")).toContain("attachment");
    expect(await file.text()).toBe(pdf);
  });

  it("refuses a missing PDF instead of opening a viewer", async () => {
    const file = await preview(await programme(), "docs/missing.pdf", "", frame);
    expect(file.status).toBe(404);
  });
});
