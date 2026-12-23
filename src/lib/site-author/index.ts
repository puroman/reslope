import { rbacQuery } from "../db";
import type { Site } from "../types";

export async function siteAuthorName({ ownerId }: Pick<Site, "ownerId">) {
  if (!ownerId) return null;
  const [row] = await rbacQuery("SELECT public_display_name AS credit FROM users WHERE id=$1", [ownerId]);
  if (typeof row?.credit === "string") return row.credit;
}

export async function readerVisit(site: Site, entry: string, versions: number | Promise<number>, pinnedVersionId?: string | null) {
  const { createdAt, updatedAt } = site;
  const [authorName, versionCount] = await Promise.all([siteAuthorName(site), versions]);
  return { entry, versionCount, authorName, createdAt, updatedAt, ...(pinnedVersionId && { pinnedVersionId }) };
}
