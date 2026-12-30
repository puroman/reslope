import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import { illustrationSchema } from "@reslope/contracts/covers/input";
import { coverType, type CoverDetails } from "@reslope/contracts/covers";
import { isIn, rbacQuery } from "@/lib/db";

/** Only versions already admitted by projectStatuses. Fetch no file, path, image or
 * legacy preview body, including for a pin or a retired/replaced artifact. */
export async function directoryCovers(statuses: Map<string, ArtifactStatus>) {
  const versions = new Map<string, string>();
  for (const [slug, { recommended }] of statuses) {
    if (recommended?.slug === slug && recommended.basis !== "replacement") versions.set(slug, recommended.versionId);
  }
  return coversForReadableVersions(versions);
}

/** The caller checks access to each exact version before adding it to this batch. */
export async function coversForReadableVersions(versions: ReadonlyMap<string, string>) {
  const result = new Map<string, CoverDetails>();
  const ids = [...versions.values()];
  if (!ids.length) return result;
  const rows = await rbacQuery(
    `SELECT s.slug, v.id, v.document_format, p.body FROM versions v JOIN sites s ON s.id=v.site_id
     LEFT JOIN site_previews p ON p.site_id=s.id AND p.cover_version_id=v.id AND p.source='card'
       AND s.kind <> 'document' AND length(p.body) <= 8192
     WHERE v.id ${isIn(1)} AND s.deleted_at IS NULL AND s.taken_down_at IS NULL
       AND (v.document_format IS NOT NULL OR p.site_id IS NOT NULL)`, [JSON.stringify(ids)]);
  for (const row of rows) {
    const slug = String(row.slug);
    if (versions.get(slug) !== row.id) continue;
    if (row.document_format) result.set(slug, { documentFormat: row.document_format as CoverDetails["documentFormat"] });
    else if (typeof row.body === "string") {
      try {
        const parsed = illustrationSchema.safeParse(JSON.parse(row.body));
        if (parsed.success) result.set(slug, { illustration: parsed.data });
      } catch { /* An old writer may have replaced a card. Omit unreadable metadata. */ }
    }
  }
  return result;
}

/** The anonymous listing has no tag explorer. Return only a recognized type
 * hint, never an owner's projects, people or other free-form labels. */
export async function anonymousTypeTags(statuses: ArtifactStatus[]) {
  const tags = new Map<string, string[]>();
  const slugs = new Set<string>();
  for (const { recommended } of statuses) {
    if (recommended && recommended.basis !== "replacement") slugs.add(recommended.slug);
  }
  if (!slugs.size) return tags;
  const rows = await rbacQuery(
    `SELECT s.slug, MIN(t.tag) AS tag FROM sites s JOIN site_tags t ON t.site_id=s.id
     WHERE s.slug ${isIn(1)} AND s.deleted_at IS NULL AND s.taken_down_at IS NULL
       AND t.tag LIKE 'type:%' GROUP BY s.slug`, [JSON.stringify([...slugs])]);
  for (const row of rows) {
    const type = [String(row.tag)];
    if (coverType({ kind: "single", tags: type }) !== "generic") tags.set(String(row.slug), type);
  }
  return tags;
}
