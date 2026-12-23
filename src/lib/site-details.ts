import type { RbacQuery } from "@/lib/rbac-store";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { BadRequestError } from "@/lib/errors";
import { config } from "@/lib/config";
import { invalidateContentMetadata } from "@/lib/db-content-index";
import { refreshContentMetadata, scheduleContentIndex } from "@/lib/retrieval/content-index";

export const DESCRIPTION_MAX_CHARS = 200;

export function normalizeDescription(raw: string): string {
  const text = raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  if ([...text].length > DESCRIPTION_MAX_CHARS) throw new BadRequestError(`description is longer than ${DESCRIPTION_MAX_CHARS} characters`);
  return text;
}

export async function getDescription(siteId: string): Promise<string | null> {
  const [row] = await rbacQuery("SELECT description FROM site_details WHERE site_id=$1", [siteId]);
  return row ? String(row.description) : null;
}

export async function setDescription(siteId: string, raw: string, userId: string | null, transaction?: RbacQuery): Promise<string | null> {
  if (!transaction) {
    const description = await rbacTransaction(q => setDescription(siteId, raw, userId, q));
    scheduleContentIndex(siteId, "metadata");
    return description;
  }
  const q = transaction;
  const description = normalizeDescription(raw);
  await q(`SELECT title FROM sites WHERE id=$1${config.dbDriver === "postgres" ? " FOR UPDATE" : ""}`, [siteId]);
  if (!description) {
    await q("DELETE FROM site_details WHERE site_id=$1", [siteId]);
  } else {
    await q(
      `INSERT INTO site_details(site_id, description, updated_by, updated_at) VALUES($1, $2, $3, $4)
       ON CONFLICT (site_id) DO UPDATE SET description = excluded.description, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      [siteId, description, userId, Date.now()],
    );
  }
  await invalidateContentMetadata(q, siteId);
  await refreshContentMetadata(q, siteId);
  return description || null;
}

export async function descriptionsForSlugs(slugs: readonly string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!slugs.length) return map;
  const rows = await rbacQuery(`SELECT s.slug, d.description FROM site_details d JOIN sites s ON s.id=d.site_id WHERE s.slug IN (${slugs.map((_, i) => `$${i + 1}`).join(",")})`, [...slugs]);
  for (const row of rows) map.set(String(row.slug), String(row.description));
  return map;
}
