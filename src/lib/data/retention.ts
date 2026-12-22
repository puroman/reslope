import { rbacQuery, siteDataTransaction } from "@/lib/db";
import { pruneStaleDataThumbnail } from "@/lib/thumbnail-snapshot";
import type { RbacQuery } from "@/lib/rbac-store";
import { readSiteDataPointer, type SiteDataPointer } from "@/lib/site-data-pointer";
import { dataGenerationFilename, getGenerations, type Generations } from "@/lib/storage";
import { retainedSnapshots, snapshotHistory, SnapshotCache } from "./snapshot";

const SITE_BATCH_SIZE = 8;
const DELETE_LIMIT = 100;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const TICK_MS = 5_000;
const MAX_PENDING_SITES = 100;

type RetentionStorage = Pick<Generations, "readDataGeneration" | "listDataGenerations" | "removeDataGeneration">;
type PruneOptions = { now?: number; deleteLimit?: number; storage?: RetentionStorage; lock?: typeof siteDataTransaction };

async function committedHistory(storage: RetentionStorage, current: SiteDataPointer): Promise<SiteDataPointer[]> {
  const cache = new SnapshotCache();
  try {
    return await cache.withFile(storage, current.siteId, current, snapshotHistory);
  } finally {
    cache.clear();
  }
}

async function liveSite(q: RbacQuery, siteId: string): Promise<boolean> {
  const [site] = await q("SELECT id FROM sites WHERE id=$1 AND deleted_at IS NULL", [siteId]);
  return Boolean(site);
}

export async function pruneDataSnapshots(siteId: string, {
  now, deleteLimit = DELETE_LIMIT, storage = getGenerations(), lock = siteDataTransaction,
}: PruneOptions = {}): Promise<number> {
  return (await lock(siteId, async q => {
    if (!(await liveSite(q, siteId))) return 0;
    await pruneStaleDataThumbnail(q, siteId, true);
    const current = await readSiteDataPointer(q, siteId);
    const listed = await storage.listDataGenerations(siteId);
    for (const { key } of listed) dataGenerationFilename(siteId, key);
    if (current && !listed.some(entry => entry.key === current.objectKey && entry.byteSize === current.byteSize)) {
      throw new Error("Current snapshot missing from storage listing or has the wrong size");
    }
    if (listed.length <= (current ? 1 : 0)) return 0;

    const history = current ? await committedHistory(storage, current) : [];
    const retained = new Set(current ? retainedSnapshots(current, history, now).map(pointer => pointer.objectKey) : []);

    const expired = listed.filter(({ key }) => !retained.has(key)).slice(0, deleteLimit);
    let deleted = 0;
    for (const { key } of expired) {
      if (!(await liveSite(q, siteId))) break;
      await storage.removeDataGeneration(siteId, key);
      deleted++;
    }
    return deleted;
  }, true)) ?? 0;
}

async function pruneSite(siteId: string, options?: PruneOptions) {
  try {
    return { deleted: await pruneDataSnapshots(siteId, options), errors: 0 };
  } catch (error) {
    console.error("[data-retention] sweep failed for", siteId, error);
    return { deleted: 0, errors: 1 };
  }
}

export async function runDataRetentionBatch({ after = "", limit = SITE_BATCH_SIZE, ...options }: PruneOptions & {
  after?: string | null; limit?: number;
} = {}) {
  const sites = await rbacQuery(`
    SELECT s.id FROM sites s
    WHERE s.deleted_at IS NULL AND s.id > $1 AND (s.has_data_upload
      OR EXISTS (SELECT 1 FROM site_data d WHERE d.site_id=s.id)
      OR EXISTS (SELECT 1 FROM site_thumbnails t WHERE t.site_id=s.id AND t.data_digest IS NOT NULL))
    ORDER BY s.id LIMIT $2`,
    [after ?? "", limit + 1],
  );
  const page = sites.slice(0, limit);
  let deleted = 0;
  let errors = 0;
  for (const { id } of page) {
    const result = await pruneSite(String(id), options);
    deleted += result.deleted;
    errors += result.errors;
  }
  return { deleted, errors, next: sites.length > limit ? String(page[page.length - 1].id) : null };
}

let enqueue: ((siteId: string) => void) | undefined;

export function scheduleDataRetention(siteId: string): void {
  enqueue?.(siteId);
}

export function startDataRetentionWorker() {
  const pending = new Set<string>();
  enqueue = siteId => { if (pending.size < MAX_PENDING_SITES) pending.add(siteId); };
  let after: string | null = null;
  let nextSweepAt = 0;
  let running: Promise<void> | undefined;

  async function tick() {
    const hints = [...pending].slice(0, SITE_BATCH_SIZE);
    for (const siteId of hints) {
      pending.delete(siteId);
      await pruneSite(siteId);
    }
    if (Date.now() < nextSweepAt) return;
    after = (await runDataRetentionBatch({ after })).next;
    if (after === null) nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
  }

  const timer = setInterval(() => {
    running ??= tick().catch(error => {
      console.error("[data-retention] batch failed", error);
    }).finally(() => { running = undefined; });
  }, TICK_MS).unref();

  return {
    async stop() {
      enqueue = undefined;
      clearInterval(timer);
      await running;
    },
  };
}
