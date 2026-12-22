import { afterEach, describe, expect, it, vi } from "vitest";
import { createSite, deleteSite } from "@/lib/sites";
import * as uploads from "@/lib/db-uploads";
import { getSiteBySlug, getVersion, purgeDeletedSite, restoreDeletedSite, softDeleteSite } from "@/lib/db-sites";
import { createId, SlugConflictError } from "@/lib/metadata-model";
import { commitVersion, insertSiteWithVersion } from "@/lib/publication-service";
import { reconcileOrphans } from "@/lib/reconcile";
import { getPublisher } from "@/lib/storage";
import { u8 } from "./helpers";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function publication(slug: string, html = "x") {
  const siteId = createId("site");
  const id = createId("ver");
  const bytes = u8(html);
  const site = { id: siteId, slug, title: "A", kind: "single", editToken: "t", visibility: "public" } as const;
  const version = { id, siteId, entry: "index.html", fileCount: 1, byteSize: bytes.length, source: "upload" } as const;
  return {
    id,
    write: () => getPublisher().writeVersionFiles(siteId, id, [{ relpath: version.entry, bytes }]),
    commit: () => insertSiteWithVersion(site, version),
    stat: () => getPublisher().stat(siteId, id, version.entry),
  };
}

const paste = (title: string) => createSite({ mode: "paste", html: `<title>${title}</title><body>x</body>` });
const sweep = (options?: { dryRun: boolean }) => reconcileOrphans({ graceMs: -Infinity, ...options });

describe("Publication metadata", () => {
  it("links the first version and its site in both directions", async () => {
    const first = publication("atomic-1", "<h1>x</h1>");
    await first.write();
    await first.commit();
    const site = await getSiteBySlug("atomic-1");
    expect(site?.currentVersionId).toBe(first.id);
    expect(await getVersion(first.id)).toMatchObject({ siteId: site!.id, byteSize: 10 });
  });

  it("refuses a second publication at an occupied slug", async () => {
    const first = publication("dup-slug");
    await first.commit();
    await expect(publication("dup-slug").commit()).rejects.toBeInstanceOf(SlugConflictError);
    expect((await getSiteBySlug("dup-slug"))?.currentVersionId).toBe(first.id);
  });

  it("does not insert an edit for a deleted site", async () => {
    const { site } = await paste("Del");
    await softDeleteSite(site.id);
    const id = createId("ver");
    expect(await commitVersion(site.id, {
      id, siteId: site.id, entry: "index.html", fileCount: 1, byteSize: 1, source: "edit",
    })).toBe("gone");
    expect(await getVersion(id)).toBeNull();
  });
});

describe("Version files during reconciliation", () => {
  it("rechecks a version committed during the upload lookup", async () => {
    const pending = publication("mid-sweep");
    await pending.write();
    vi.spyOn(uploads, "getUploadSessionRow").mockImplementation(async id => {
      if (id === pending.id) await pending.commit();
      return null;
    });
    await sweep({ dryRun: false });
    expect(await getVersion(pending.id)).not.toBeNull();
    expect(await pending.stat()).toBe("file");
  });

  it("retains files referenced by a live version", async () => {
    const { site, version } = await paste("Live");
    await sweep({ dryRun: false });
    expect(await getPublisher().stat(site.id, version.id, version.entry)).toBe("file");
  });

  it("removes a tree without metadata after grace", async () => {
    const orphan = publication("orphan", "<h1>orphan</h1>");
    await orphan.write();
    expect(await orphan.stat()).toBe("file");
    await sweep();
    expect(await orphan.stat()).toBe("missing");
  });

  it("protects a fresh tree for an hour", async () => {
    const fresh = publication("fresh", "<h1>fresh</h1>");
    await fresh.write();
    const result = await reconcileOrphans({ graceMs: 3_600_000, dryRun: false });
    expect(result.skippedByGrace).toBeGreaterThanOrEqual(1);
    expect(await fresh.stat()).toBe("file");
  });

  it("leaves orphan files in place during a dry run", async () => {
    const fresh = publication("fresh", "<h1>fresh</h1>");
    await fresh.write();
    expect(await sweep({ dryRun: true })).toMatchObject({ deletedVersions: 0 });
    expect(await fresh.stat()).toBe("file");
  });

  it("collects files left behind after purge", async () => {
    const { site, version } = await paste("Purged");
    await softDeleteSite(site.id);
    expect(await purgeDeletedSite(site.id, Date.now(), Date.now(), async () => {})).toBe(true);
    const stat = () => getPublisher().stat(site.id, version.id, version.entry);
    expect(await stat()).toBe("file");
    await sweep();
    expect(await stat()).toBe("missing");
  });

  it("can restore a deleted site even after its retention window closes", async () => {
    const { site, version } = await paste("D");
    expect(await deleteSite(site.slug)).toBe(true);
    vi.stubEnv("RESLOPE_DELETED_RETENTION_DAYS", "0");
    await sweep();
    vi.unstubAllEnvs();
    expect(await restoreDeletedSite(site.id)).toBe(true);
    expect(await getPublisher().stat(site.id, version.id, version.entry)).toBe("file");
  });
});
