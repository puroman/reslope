import type { Site } from "@/lib/types";
export function readerVersionAllowed(site: Pick<Site, "currentVersionId" | "officialVersionId">, versionId: string, fixedVersionId?: string | null): boolean {
  return fixedVersionId ? versionId === fixedVersionId : versionId === site.currentVersionId || versionId === site.officialVersionId;
}
