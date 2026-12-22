import { randomUUID } from "node:crypto";
import { contentTransaction, rbacQuery } from "@/lib/db";
import { buildHistoryPack, unpackHistoryFile } from "@/lib/history-pack";
import { VersionedS3Storage, sha256 } from "@/lib/versioned-s3";
import { limits } from "@/lib/config";
import type { RbacQuery } from "@/lib/rbac-store";

const maxFile = 24 * 1024 * 1024;
const maxBatch = 48 * 1024 * 1024;
const grace = 3600_000;
const historical = `NOT EXISTS (
  SELECT 1 FROM s3_version_files live LEFT JOIN versions v ON v.id=live.version_id
  LEFT JOIN sites s ON s.id=live.site_id
  WHERE live.site_id=c.site_id AND live.digest=c.digest
    AND (v.id IS NULL OR s.current_version_id=live.version_id))`;
const eligible = `c.pack_id IS NULL AND c.attempted_at IS NULL AND c.size_bytes BETWEEN 1024 AND ${maxFile}
  AND ${historical}
  AND NOT EXISTS (SELECT 1 FROM s3_version_files media WHERE media.site_id=c.site_id AND media.digest=c.digest
    AND lower(media.path) NOT LIKE '%.html' AND lower(media.path) NOT LIKE '%.css'
    AND lower(media.path) NOT LIKE '%.js' AND lower(media.path) NOT LIKE '%.json'
    AND lower(media.path) NOT LIKE '%.zip' AND media.path<>'.artifact-package/original')`;
const candidates = `FROM s3_content c JOIN s3_version_files f ON c.site_id=f.site_id AND c.digest=f.digest
  JOIN sites s ON s.id=c.site_id WHERE s.deleted_at IS NULL AND ${eligible}`;

async function packNext(storage: VersionedS3Storage) {
  const now = Date.now(),
    lease = randomUUID();
  const [group] = await rbacQuery(
    `INSERT INTO s3_pack_leases(site_id,path,lease,lease_until)
    SELECT c.site_id,f.path,$1,$2 ${candidates} AND NOT EXISTS
      (SELECT 1 FROM s3_pack_leases l WHERE l.site_id=c.site_id AND l.path=f.path AND l.lease_until>$3)
    GROUP BY c.site_id,f.path HAVING COUNT(DISTINCT c.digest)>=2
      AND (COUNT(DISTINCT c.digest)>=8 OR MIN(f.written_at)<$4)
    ORDER BY MIN(f.written_at) LIMIT 1
    ON CONFLICT(site_id,path) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
      WHERE s3_pack_leases.lease_until<=$3 RETURNING site_id,path`,
    [lease, now + 600_000, now, now - 24 * grace],
  );
  if (!group) return;
  const site = String(group.site_id),
    path = String(group.path);
  await packGroup(storage, site, path);
  await rbacQuery("DELETE FROM s3_pack_leases WHERE site_id=$1 AND path=$2 AND lease=$3", [site, path, lease]);
}

async function packGroup(storage: VersionedS3Storage, site: string, path: string) {
  const rows = await rbacQuery(
    `SELECT c.digest,c.size_bytes ${candidates} AND c.site_id=$1 AND f.path=$2
      GROUP BY c.digest,c.size_bytes ORDER BY MIN(f.written_at),c.digest LIMIT 12`,
    [site, path],
  );
  const files: Buffer[] = [],
    digests: string[] = [];
  let size = 0;
  for (const row of rows) {
    if (size + Number(row.size_bytes) > maxBatch) break;
    const digest = String(row.digest);
    const file = Buffer.from(await storage.objects.read(site, "blobs", digest));
    if (sha256(file) !== digest) throw new Error("History source digest mismatch");
    files.push(file);
    digests.push(digest);
    size += file.length;
  }
  if (files.length < 2) return;
  const { pack, ids } = await buildHistoryPack(files);
  const useful = pack.length < size * 0.85 && pack.length <= limits.maxFileBytes;
  if (useful) {
    for (let i = 0; i < files.length; i++) {
      if (sha256(await unpackHistoryFile(pack, ids[i], files[i].length)) !== digests[i])
        throw new Error("History pack verification failed");
    }
  }
  await contentTransaction(site, async (q) => {
    const available = await q(
      `SELECT DISTINCT c.digest ${candidates} AND c.site_id=$1 AND f.path=$2
        AND c.digest IN (${digests.map((_, i) => "$" + (i + 3)).join(",")})`,
      [site, path, ...digests],
    );
    if (available.length !== digests.length) return;
    if (useful) {
      const id = sha256(pack);
      await storage.objects.writeFileToVersion(site, "packs", id, pack);
      if ((await storage.objects.hashFile(site, "packs", id)).digest !== id)
        throw new Error("Uploaded pack digest mismatch");
      await q("INSERT INTO s3_packs(site_id,pack_id,created_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [
        site,
        id,
        Date.now(),
      ]);
      for (let i = 0; i < files.length; i++) {
        await q("UPDATE s3_content SET pack_id=$1,object_id=$2,cleanup_after=$3 WHERE site_id=$4 AND digest=$5", [
          id,
          ids[i],
          Date.now() + grace,
          site,
          digests[i],
        ]);
      }
    } else {
      for (const digest of digests)
        await q("UPDATE s3_content SET attempted_at=$1 WHERE site_id=$2 AND digest=$3", [
          Date.now(),
          site,
          digest,
        ]);
    }
  });
}

async function indexNext(storage: VersionedS3Storage) {
  const now = Date.now(),
    leaseUntil = now + grace;
  const [version] = await rbacQuery(
    `INSERT INTO s3_indexed_versions(site_id,version_id,retry_after)
    SELECT v.site_id,v.id,$2 FROM versions v JOIN sites s ON s.id=v.site_id
    LEFT JOIN s3_indexed_versions i ON i.version_id=v.id WHERE s.deleted_at IS NULL AND (i.version_id IS NULL OR i.retry_after<$1)
    ORDER BY v.created_at LIMIT 1
    ON CONFLICT(version_id) DO UPDATE SET retry_after=excluded.retry_after WHERE s3_indexed_versions.retry_after<$1
    RETURNING site_id,version_id`,
    [now, leaseUntil],
  );
  if (!version) return false;
  await storage.indexLegacyVersion(String(version.site_id), String(version.version_id), leaseUntil);
  return true;
}

async function cleanNext(storage: VersionedS3Storage) {
  const now = Date.now();
  async function visit(sql: string, params: number[], work: (q: RbacQuery, site: string, id: string) => Promise<void>) {
    const [row] = await rbacQuery(sql, params);
    if (!row) return;
    const site = String(row.site_id),
      id = String(row.id);
    await contentTransaction(site, (q) => work(q, site, id));
  }
  await visit(
    "SELECT site_id,version_id AS id FROM s3_indexed_versions WHERE cleanup_after < $1 LIMIT 1",
    [now],
    async (q, site, id) => {
      await storage.removeSourceTree(site, id);
      await q("UPDATE s3_indexed_versions SET cleanup_after=NULL WHERE site_id=$1 AND version_id=$2", [site, id]);
    },
  );
  await visit(
    "SELECT site_id,digest AS id FROM s3_content WHERE cleanup_after < $1 LIMIT 1",
    [now],
    async (q, site, id) => {
      const rows = await q(
        "UPDATE s3_content SET cleanup_after=NULL WHERE site_id=$1 AND digest=$2 AND pack_id IS NOT NULL AND cleanup_after<$3 RETURNING digest",
        [site, id, now],
      );
      if (rows.length) await storage.objects.deleteFile(site, "blobs", id);
    },
  );
  const unused =
    "NOT EXISTS(SELECT 1 FROM s3_version_files f WHERE f.site_id=s3_content.site_id AND f.digest=s3_content.digest)";
  await visit(`SELECT site_id,digest AS id FROM s3_content WHERE ${unused} LIMIT 1`, [], async (q, site, id) => {
    const rows = await q(`DELETE FROM s3_content WHERE site_id=$1 AND digest=$2 AND ${unused} RETURNING digest`, [
      site,
      id,
    ]);
    if (rows.length) await storage.objects.deleteFile(site, "blobs", id);
  });
  const unreferenced =
    "NOT EXISTS(SELECT 1 FROM s3_content c WHERE c.site_id=s3_packs.site_id AND c.pack_id=s3_packs.pack_id)";
  await visit(
    `SELECT site_id,pack_id AS id FROM s3_packs WHERE ${unreferenced} AND created_at<$1 LIMIT 1`,
    [now - grace],
    async (q, site, id) => {
      const rows = await q(
        `DELETE FROM s3_packs WHERE site_id=$1 AND pack_id=$2 AND ${unreferenced} RETURNING pack_id`,
        [site, id],
      );
      if (rows.length) await storage.objects.deleteFile(site, "packs", id);
    },
  );
}

export async function runHistoryMaintenance(storage: VersionedS3Storage) {
  const indexed = await indexNext(storage);
  await packNext(storage);
  await cleanNext(storage);
  return indexed;
}

export function startHistoryWorker() {
  const storage = new VersionedS3Storage("package");
  const idleDelay = 10_000;
  const backfillDelay = 1_000;
  let stopped = false;
  let pending: Promise<void> | undefined;
  let timer = schedule(idleDelay);

  function schedule(delay: number) {
    return setTimeout(() => {
      pending = run();
    }, delay).unref();
  }

  async function run() {
    let delay = idleDelay;
    try {
      if (await runHistoryMaintenance(storage)) delay = backfillDelay;
    } catch (error) {
      console.error("[s3-history]", error);
    } finally {
      if (!stopped) timer = schedule(delay);
    }
  }

  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await pending;
    },
  };
}
