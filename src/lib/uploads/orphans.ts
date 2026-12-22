export interface StoredVersion { siteId: string; versionId: string; newestMtime: number }

export interface OrphanIo {
  stored(): Promise<StoredVersion[]>;
  version(id: string): Promise<{ siteId: string } | null>;
  site(id: string): Promise<{ purgedAt?: number | null } | null>;
  isUploading(id: string): Promise<boolean>;
  remove(version: StoredVersion): Promise<void>;
}

export interface Sweep { dryRun: boolean; now: number; graceMs: number }

/**
 * Removes stored files that no version, open upload or restorable site needs.
 * A deleted site keeps its files here: the purge job removes them, after it has made the site impossible to restore.
 */
export async function sweepOrphans(io: OrphanIo, { dryRun, now, graceMs }: Sweep) {
  const kept = new Set<string>();
  async function isOrphan({ siteId, versionId }: StoredVersion): Promise<boolean> {
    let version = await io.version(versionId);
    if (!version) {
      if (await io.isUploading(versionId)) return false;
      // A commit that finished between the two reads took the upload with it.
      version = await io.version(versionId);
    }
    if (version?.siteId !== siteId) return true;
    if (kept.has(siteId)) return false;
    const site = await io.site(siteId);
    if (!site || site.purgedAt) return true;
    kept.add(siteId);
    return false;
  }

  const stored = await io.stored();
  const result = { dryRun, scannedVersions: stored.length, orphanVersions: 0, skippedByGrace: 0, deletedVersions: 0, errors: 0 };
  for (const version of stored) {
    if (!await isOrphan(version)) continue;
    result.orphanVersions++;
    // The record of a new version is written after its files.
    if (now - version.newestMtime < graceMs) result.skippedByGrace++;
    else if (!dryRun) await io.remove(version).then(() => { result.deletedVersions++; }, () => { result.errors++; });
  }
  return result;
}
