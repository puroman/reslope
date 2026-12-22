import { describe, expect, it } from "vitest";
import { dataPath } from "@/lib/config";
import { indexCurrentContent } from "@/lib/retrieval/content-index";
import { servePreviewFile } from "@/lib/preview";
import { createSite, deleteSite, getSiteView, listSites } from "@/lib/sites";
import { exists, folderFiles, readVersionFile } from "./helpers";

describe("Removing a publication from the list", () => {
  it("closes the reader link and retains the version files for recovery", async () => {
    const files = folderFiles({ "index.html": "<h1>bye</h1>", "a.css": "x" });
    const { site, version } = await createSite({ mode: "folder", files });
    const directory = dataPath("sites", site.id);
    expect(await exists(directory)).toBe(true);
    expect(await deleteSite(site.slug)).toBe(true);

    expect(await getSiteView(site.slug)).toBeNull();
    expect(await exists(directory)).toBe(true);
    const response = await servePreviewFile(site.slug, undefined);
    expect(response.status).toBe(404);
    expect((await listSites()).some(row => row.slug === site.slug)).toBe(false);
    expect(await indexCurrentContent(site.id, { versionId: version.id })).toBe("stale");
    expect(await readVersionFile(site.id, version.id, "index.html")).toBe("<h1>bye</h1>");
    expect(await readVersionFile(site.id, version.id, "a.css")).toBe("x");
  });

  it("only the first removal reports a change", async () => {
    const { site } = await createSite({ mode: "paste", html: "<body>x</body>" });
    expect(await deleteSite(site.slug)).toBe(true);
    expect(await deleteSite(site.slug)).toBe(false);
    expect(await deleteSite("no-such-slug")).toBe(false);
  });

  it("reports no change for an unknown link", async () => {
    expect(await deleteSite("no-such-slug")).toBe(false);
  });
});
