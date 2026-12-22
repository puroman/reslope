import { rbacQuery, type Database } from "@/lib/db";
import { toSite, type InsertAuditInput, type InsertSiteInput, type InsertVersionInput, type VersionCommit } from "@/lib/metadata-model";
import { assertPublicationFixture, translateSlugConflict, writePublicationCreation, writePublicationVersion } from "@/lib/publication-commit";
import { notifySiteVersion } from "@/lib/site-events";

export { assertPublicationFixture };

type Store = Pick<Database, "rbacTransaction">;

function fixture(audit?: InsertAuditInput) {
  assertPublicationFixture();
  return { kind: "fixture" as const, audit };
}

export async function insertSiteWithVersionForTests(
  store: Store, site: InsertSiteInput, first: InsertVersionInput, audit?: InsertAuditInput,
) {
  const context = fixture(audit);
  try {
    await store.rbacTransaction(query => writePublicationCreation(query, site, first, context));
  } catch (error) {
    translateSlugConflict(error);
  }
}

export async function addVersionForTests(
  store: Store, dialect: string, id: string, next: InsertVersionInput, audit?: InsertAuditInput, expected?: string,
): Promise<VersionCommit> {
  const context = fixture(audit);
  const lock = dialect === "postgres" ? " FOR UPDATE" : "";
  return store.rbacTransaction(async query => {
    const [current] = await query("SELECT * FROM sites WHERE id=$1" + lock, [id]);
    if (!current || current.deleted_at != null) return "gone";
    const site = toSite(current);
    if (expected !== undefined && expected !== site.currentVersionId) return "stale";
    await writePublicationVersion(query, site, next, context);
    return "applied";
  });
}

export async function setCurrentVersion(siteId: string, versionId: string) {
  assertPublicationFixture();
  await rbacQuery("UPDATE sites SET updated_at=$1, current_version_id=$2 WHERE deleted_at IS NULL AND id=$3",
    [Date.now(), versionId, siteId]);
  notifySiteVersion(siteId, versionId);
}
