import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { upsertUser } from "@/lib/db-accounts";
import { drainAfterResponseWork } from "@/lib/deferred-work";
import { searchSites } from "@/lib/lookup";
import { createEditToken, createId } from "@/lib/metadata-model";
import { insertSiteWithVersion } from "@/lib/publication-service";
import { __resetRateLimitForTests } from "@/lib/ratelimit";
import { createSite } from "@/lib/sites";
import { __resetStorageForTests, getPublisher } from "@/lib/storage";
import type { UploadInput } from "@/lib/types";
import { folderFiles } from "../helpers";
import { isolatePostgres } from "../fixtures/isolated-postgres";

isolatePostgres();

export const html = (title: string, body: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

export async function account() {
  const key = createId("person");
  return (await upsertUser({ authProvider: "fixture", providerSubject: key, email: `${key}@example.test`, emailVerified: true })).id;
}

async function catalog(ids: Set<string>) {
  const ownerId = await account();
  const find = (q: string, viewer: Parameters<typeof searchSites>[0] = { userId: ownerId }) => searchSites(viewer, q, 10);
  const publish = async (input: UploadInput, owner: Parameters<typeof createSite>[1] = { ownerId }) => {
    const { site } = await createSite(input, owner);
    ids.add(site.id);
    await drainAfterResponseWork();
    return site;
  };
  const page = (title: string, body: string, owner?: Parameters<typeof createSite>[1]) =>
    publish({ mode: "paste", html: html(title, `<p>${body}</p>`) }, owner);

  // Simulate a publication that predates indexing, optionally without its stored files.
  async function legacy(visibility: "public" | "private", missing = false) {
    const id = createId("site"), version = createId("ver"), slug = id.slice(-12);
    const contents = html("Ledger", "<p>Steam timetable</p>");
    if (!missing) await getPublisher().writeVersionFiles(id, version, folderFiles({ "index.html": contents }));
    await insertSiteWithVersion({
      id, slug, ownerId, visibility, kind: "single", title: "Ledger", editToken: createEditToken(), anonOwnerId: null,
    }, { id: version, siteId: id, entry: "index.html", byteSize: contents.length, fileCount: 1, source: "upload" });
    ids.add(id);
    return { id, slug, version };
  }
  return { ownerId, page, publish, find, legacy, ids, slugs: async (q: string) => (await find(q)).map(hit => hit.slug) };
}

export type Catalog = Awaited<ReturnType<typeof catalog>>;

export const it = test.extend<{ library: Catalog }>({
  library: async ({}, exercise) => {
    const root = await mkdtemp(join(tmpdir(), "catalog-"));
    vi.stubEnv("RESLOPE_DATA_DIR", root).stubEnv("RESLOPE_DEFAULT_VISIBILITY", "private").stubEnv("RESLOPE_CREATE_POLICY", "open");
    vi.stubEnv("RESLOPE_OIDC_ISSUER", "https://login.example.test").stubEnv("RESLOPE_OIDC_CLIENT_ID", "reader").stubEnv("RESLOPE_OIDC_CLIENT_SECRET", "fixture");
    __resetRateLimitForTests();
    const ids = new Set<string>();
    try {
      await exercise(await catalog(ids));
    } finally {
      vi.restoreAllMocks();
      await drainAfterResponseWork();
      // Maintenance scans every site in the isolated PostgreSQL schema.
      if (process.env.RESLOPE_DB_DRIVER === "postgres") {
        for (const id of ids) await rbacQuery("DELETE FROM sites WHERE id=$1", [id]);
      }
      await closeDbForTests();
      __resetStorageForTests();
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  },
});
