import { createHash, randomUUID } from "node:crypto";
import { config, limits } from "@/lib/config";
import { BadRequestError } from "@/lib/errors";
import { contentTransaction, rbacQuery } from "@/lib/db";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";
import { openBucket, remoteVersions, settings } from "./storage/connect";
import { RemoteVersions } from "./storage/rules/downloads";
import { mapLimit, PackedRangeError, StorageError } from "./storage/rules/objects";
import { measureUpload } from "./storage/rules/versions";
import {
  DATA_GENERATIONS_DIR, safeRelativePath, safeStorageSegment, safeVersionId,
  type StoragePathMode,
} from "@/lib/storage/rules/paths";
import type { UploadFile } from "@/lib/types";
import { unpackHistoryFile } from "@/lib/history-pack";

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export class VersionedS3Storage extends RemoteVersions {
  readonly objects = remoteVersions("package", undefined, "content");
  constructor(mode: StoragePathMode = "website", private source = openBucket(mode)) {
    super(source, settings(mode, true));
  }

  private file(site: string, version: string, path: string) {
    return rbacQuery(
      `SELECT c.* FROM s3_version_files f JOIN s3_content c ON f.site_id=c.site_id AND f.digest=c.digest
      WHERE f.site_id=$1 AND f.version_id=$2 AND f.path=$3`,
      [safeStorageSegment(site), safeVersionId(version), safeRelativePath(path, this.pathMode)],
    ).then((rows) => rows[0]);
  }

  async fileDigest(site: string, version: string, path: string): Promise<string | undefined> {
    const row = await this.file(site, version, path);
    return row ? String(row.digest) : undefined;
  }

  private async record(
    q: RbacQuery,
    site: string,
    version: string,
    path: string,
    digest: string,
    size: number,
    upload: () => Promise<void>,
  ) {
    const [row] = await q(`SELECT * FROM s3_content WHERE site_id=$1 AND digest=$2`, [site, digest]);
    if (!row || row.pack_id) {
      await upload();
      await q(
        `INSERT INTO s3_content(site_id,digest,size_bytes) VALUES($1,$2,$3)
        ON CONFLICT(site_id,digest) DO UPDATE SET pack_id=NULL,object_id=NULL,cleanup_after=NULL,attempted_at=NULL`,
        [site, digest, size],
      );
    }
    await q(
      `INSERT INTO s3_version_files(site_id,version_id,path,digest,written_at) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(site_id,version_id,path) DO UPDATE SET digest=excluded.digest,written_at=excluded.written_at`,
      [site, version, path, digest, Date.now()],
    );
  }

  private async forgetReference(site: string, version: string, path: string) {
    await rbacQuery(`DELETE FROM s3_version_files WHERE site_id=$1 AND version_id=$2 AND path=$3`, [
      site,
      version,
      safeRelativePath(path, this.pathMode),
    ]);
  }

  override async writeFileToVersion(site: string, version: string, path: string, bytes: Uint8Array) {
    safeStorageSegment(site);
    safeVersionId(version);
    if (!config.s3HistoryEnabled) {
      await super.writeFileToVersion(site, version, path, bytes);
      await this.forgetReference(site, version, path);
      return;
    }
    const safe = safeRelativePath(path, this.pathMode);
    if (bytes.length > limits.maxFileBytes) throw new BadRequestError("File exceeds the size limit");
    const digest = sha256(bytes);
    await contentTransaction(site, (q) =>
      this.record(q, site, version, safe, digest, bytes.length, () =>
        this.objects.writeFileToVersion(site, "blobs", digest, bytes),
      ),
    );
  }

  override async writeVersionFiles(site: string, version: string, input: readonly UploadFile[]) {
    safeStorageSegment(site);
    safeVersionId(version);
    if (!config.s3HistoryEnabled) return super.writeVersionFiles(site, version, input);
    measureUpload(input, limits);
    const paths = new Map(input.map((file) => [safeRelativePath(file.relpath, this.pathMode), file.bytes]));
    const entries = [...paths].map(([path, bytes]) => ({ path, bytes, digest: sha256(bytes) }));
    await contentTransaction(site, async (q) => {
      for (let offset = 0; offset < entries.length; offset += 128) {
        const batch = entries.slice(offset, offset + 128);
        const unique = new Map(batch.map((file) => [file.digest, file.bytes]));
        const hashes = [...unique.keys()];
        const found = await q(
          `SELECT digest FROM s3_content WHERE site_id=$1 AND pack_id IS NULL
          AND digest IN (${hashes.map((_, i) => "$" + (i + 2)).join(",")})`,
          [site, ...hashes],
        );
        for (const row of found) unique.delete(String(row.digest));
        const missing = [...unique];
        await mapLimit(missing, 16, ([digest, bytes]) =>
          this.objects.writeFileToVersion(site, "blobs", digest, bytes),
        );
        if (missing.length) {
          const values = missing.map((_, i) => `($1,$${i * 2 + 2},$${i * 2 + 3})`).join(",");
          await q(
            `INSERT INTO s3_content(site_id,digest,size_bytes) VALUES ${values}
            ON CONFLICT(site_id,digest) DO UPDATE SET pack_id=NULL,object_id=NULL,cleanup_after=NULL,attempted_at=NULL`,
            [site, ...missing.flatMap(([digest, bytes]) => [digest, bytes.length])],
          );
        }
        const values = batch.map((_, i) => `($1,$2,$${i * 2 + 4},$${i * 2 + 5},$3)`).join(",");
        await q(
          `INSERT INTO s3_version_files(site_id,version_id,path,digest,written_at) VALUES ${values}
          ON CONFLICT(site_id,version_id,path) DO UPDATE SET digest=excluded.digest,written_at=excluded.written_at`,
          [site, version, Date.now(), ...batch.flatMap((file) => [file.path, file.digest])],
        );
      }
    });
    return { fileCount: entries.length, byteSize: entries.reduce((sum, file) => sum + file.bytes.length, 0) };
  }

  override async writeStreamToVersion(
    site: string,
    version: string,
    path: string,
    body: ReadableStream<Uint8Array>,
  ) {
    safeStorageSegment(site);
    safeVersionId(version);
    if (!config.s3HistoryEnabled) {
      const size = await super.writeStreamToVersion(site, version, path, body);
      await this.forgetReference(site, version, path);
      return size;
    }
    const safe = safeRelativePath(path, this.pathMode);
    const hash = createHash("sha256");
    const staging = "staging_" + randomUUID();
    const stream = body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          hash.update(chunk);
          controller.enqueue(chunk);
        },
      }),
    );
    try {
      const size = await super.writeStreamToVersion(site, staging, safe, stream);
      const digest = hash.digest("hex");
      await contentTransaction(site, (q) =>
        this.record(q, site, version, safe, digest, size, () =>
          this.objects.copyObjectFrom(this, site, staging, safe, site, "blobs", digest),
        ),
      );
      return size;
    } finally {
      await super
        .deleteFile(site, staging, safe)
        .catch((error) => console.error("[s3-history] Staging cleanup deferred", error));
    }
  }

  override async read(site: string, version: string, path: string): Promise<Uint8Array> {
    const row = await this.file(site, version, path);
    if (!row) return super.read(site, version, path);
    return this.readContent(site, row);
  }

  private async readContent(site: string, row: Row) {
    if (!row.pack_id) return this.objects.read(site, "blobs", String(row.digest));
    return this.source.restore(site, String(row.digest), async () => {
      const pack = await this.objects.read(site, "packs", String(row.pack_id));
      const bytes = await unpackHistoryFile(
        Buffer.from(pack.buffer, pack.byteOffset, pack.byteLength),
        String(row.object_id),
        Number(row.size_bytes),
      );
      if (sha256(bytes) !== row.digest) throw new Error("Packed file digest mismatch");
      return bytes;
    });
  }

  override async readRange(site: string, version: string, path: string, start: number, end: number, options?: { currentOnly: true }) {
    const row = await this.file(site, version, path);
    if (!row) return super.readRange(site, version, path, start, end);
    if (!row.pack_id) return this.objects.readRange(site, "blobs", String(row.digest), start, end);
    if (options?.currentOnly) throw new PackedRangeError();
    if (start >= Number(row.size_bytes)) throw new StorageError("Invalid byte range");
    const bytes = await this.readContent(site, row);
    return { bytes: bytes.subarray(start, end + 1), total: bytes.length };
  }

  override async sizeOf(site: string, version: string, path: string) {
    const row = await this.file(site, version, path);
    return row ? Number(row.size_bytes) : super.sizeOf(site, version, path);
  }

  override async downloadUrl(site: string, version: string, path: string, filename: string, mime: string) {
    const row = await this.file(site, version, path);
    if (!row) return super.downloadUrl(site, version, path, filename, mime);
    if (!row.pack_id) return this.objects.downloadUrl(site, "blobs", String(row.digest), filename, mime);
    const digest = String(row.digest);
    await contentTransaction(site, async (q) => {
      const [latest] = await q("SELECT * FROM s3_content WHERE site_id=$1 AND digest=$2", [site, digest]);
      if (!latest) throw new Error("Download content no longer exists");
      if (!latest.pack_id) return;
      if (
        !latest.cleanup_after ||
        (await this.objects.sizeOf(site, "blobs", digest)) !== Number(latest.size_bytes)
      ) {
        await this.objects.writeFileToVersion(site, "blobs", digest, await this.readContent(site, latest));
      }
      await q("UPDATE s3_content SET cleanup_after=$1 WHERE site_id=$2 AND digest=$3", [
        Date.now() + 3600_000,
        site,
        digest,
      ]);
    });
    return this.objects.downloadUrl(site, "blobs", digest, filename, mime);
  }

  async indexLegacyVersion(site: string, version: string, leaseUntil: number) {
    const claimed = async (q: RbacQuery) =>
      (
        await q(
          `SELECT i.version_id FROM s3_indexed_versions i
      JOIN sites s ON s.id=i.site_id WHERE i.version_id=$1 AND i.retry_after=$2 AND s.deleted_at IS NULL`,
          [version, leaseUntil],
        )
      ).length > 0;
    const existing = new Set((await this.manifest(site, version)).map((row) => String(row.path)));
    const paths = await super.list(site, version);
    if (!paths.length && !existing.size) throw new Error("Committed version has no source files");
    for (const path of paths) {
      if (existing.has(path)) continue;
      const { digest, size } = await super.hashFile(site, version, path);
      const active = await contentTransaction(site, async (q) => {
        if (!(await claimed(q))) return false;
        await this.record(q, site, version, path, digest, size, async () => {
          await this.objects.copyObjectFrom(this, site, version, path, site, "blobs", digest);
          if ((await this.objects.hashFile(site, "blobs", digest)).digest !== digest)
            throw new Error("Backfilled file digest mismatch");
        });
        return true;
      });
      if (!active) return;
    }
    await contentTransaction(site, async (q) => {
      if (!(await claimed(q))) return;
      const [totals] = await q(
        `SELECT SUM(c.size_bytes) AS bytes FROM s3_version_files f JOIN s3_content c
        ON c.site_id=f.site_id AND c.digest=f.digest WHERE f.site_id=$1 AND f.version_id=$2`,
        [site, version],
      );
      const [metadata] = await q("SELECT byte_size FROM versions WHERE site_id=$1 AND id=$2", [site, version]);
      if (!metadata || Number(totals.bytes) !== Number(metadata.byte_size))
        throw new Error("Backfill differs from recorded version size");
      await q(
        "UPDATE s3_indexed_versions SET cleanup_after=$1,retry_after=NULL WHERE version_id=$2 AND retry_after=$3",
        [paths.length ? Date.now() + 3600_000 : null, version, leaseUntil],
      );
    });
  }

  private async manifest(site: string, version: string) {
    return rbacQuery(
      `SELECT f.path,f.digest,c.size_bytes,c.pack_id FROM s3_version_files f JOIN s3_content c
      ON f.site_id=c.site_id AND f.digest=c.digest WHERE f.site_id=$1 AND f.version_id=$2`,
      [safeStorageSegment(site), safeVersionId(version)],
    );
  }

  override async list(site: string, version: string) {
    const [legacy, rows] = await Promise.all([super.list(site, version), this.manifest(site, version)]);
    return [...new Set([...legacy, ...rows.map((row) => String(row.path))])].sort();
  }

  override async stat(site: string, version: string, path: string) {
    safeStorageSegment(site);
    safeVersionId(version);
    const safe = safeRelativePath(path, this.pathMode);
    const [exact] = await rbacQuery(
      `SELECT path FROM s3_version_files WHERE site_id=$1 AND version_id=$2 AND path=$3`,
      [site, version, safe],
    );
    if (exact) return "file" as const;
    const [child] = await rbacQuery(
      `SELECT path FROM s3_version_files WHERE site_id=$1 AND version_id=$2 AND substr(path,1,length($3))=$3 LIMIT 1`,
      [site, version, safe + "/"],
    );
    return child ? ("directory" as const) : super.stat(site, version, path);
  }

  override async measureVersion(site: string, version: string) {
    const rows = await this.manifest(site, version);
    if (!rows.length) return super.measureVersion(site, version);
    const sizes = new Map(rows.map((row) => [String(row.path), Number(row.size_bytes)]));
    for (const path of await super.list(site, version)) {
      if (!sizes.has(path)) sizes.set(path, (await super.sizeOf(site, version, path))!);
    }
    return {
      fileCount: sizes.size,
      byteSize: [...sizes.values()].reduce((a, b) => a + b, 0),
    };
  }

  override async copyVersionTree(site: string, from: string, to: string, dest = site) {
    safeStorageSegment(site);
    safeStorageSegment(dest);
    safeVersionId(from);
    safeVersionId(to);
    const indexed = await rbacQuery(
      "SELECT version_id FROM s3_indexed_versions WHERE version_id=$1 AND retry_after IS NULL",
      [from],
    );
    if (!indexed.length) await super.copyVersionTree(site, from, to, dest);
    const rows = await this.manifest(site, from);
    for (const row of rows) safeRelativePath(String(row.path), this.pathMode);
    if (config.s3HistoryEnabled && site === dest) {
      await contentTransaction(site, async (q) => {
        const packed = await q(
          `SELECT DISTINCT c.* FROM s3_content c JOIN s3_version_files f
          ON c.site_id=f.site_id AND c.digest=f.digest WHERE f.site_id=$1 AND f.version_id=$2 AND c.pack_id IS NOT NULL`,
          [site, from],
        );
        for (const row of packed) {
          const digest = String(row.digest);
          const bytes = await this.readContent(site, row);
          await this.objects.writeFileToVersion(site, "blobs", digest, bytes);
          await q(
            "UPDATE s3_content SET pack_id=NULL,object_id=NULL,cleanup_after=NULL,attempted_at=NULL WHERE site_id=$1 AND digest=$2",
            [site, digest],
          );
        }
        await q(
          `INSERT INTO s3_version_files(site_id,version_id,path,digest,written_at)
          SELECT site_id,$3,path,digest,$4 FROM s3_version_files WHERE site_id=$1 AND version_id=$2`,
          [site, from, to, Date.now()],
        );
      });
      return;
    }
    for (const row of rows) {
      const path = safeRelativePath(String(row.path), this.pathMode);
      const digest = String(row.digest);
      if (config.s3HistoryEnabled && !row.pack_id) {
        await contentTransaction(dest, (q) =>
          this.record(q, dest, to, path, digest, Number(row.size_bytes), () =>
            this.objects.copyObjectFrom(this.objects, site, "blobs", digest, dest, "blobs", digest),
          ),
        );
      } else {
        await this.writeFileToVersion(dest, to, path, await this.read(site, from, path));
      }
    }
  }

  async reconcileContent(dryRun: boolean, cutoff: number) {
    let orphans = 0;
    for await (const key of this.objects.storedContentKeys()) {
      if (key.modified >= cutoff) continue;
      const sql =
        key.kind === "blobs"
          ? "SELECT digest FROM s3_content WHERE site_id=$1 AND digest=$2"
          : "SELECT pack_id FROM s3_packs WHERE site_id=$1 AND pack_id=$2";
      if ((await rbacQuery(sql, [key.site, key.digest])).length) continue;
      await contentTransaction(key.site, async (q) => {
        if ((await q(sql, [key.site, key.digest])).length) return;
        orphans++;
        if (!dryRun) await this.objects.deleteFile(key.site, key.kind, key.digest);
      });
    }
    return orphans;
  }

  override async listStoredVersions() {
    const stored = await super.listStoredVersions();
    const rows = await rbacQuery(
      `SELECT site_id,version_id,MAX(written_at) AS newest FROM s3_version_files GROUP BY site_id,version_id`,
    );
    const byVersion = new Map(stored.map((v) => [v.siteId + "/" + v.versionId, v]));
    for (const row of rows) {
      const siteId = String(row.site_id),
        versionId = String(row.version_id);
      if (versionId.toLowerCase() === DATA_GENERATIONS_DIR) continue;
      const key = siteId + "/" + versionId;
      byVersion.set(key, {
        siteId,
        versionId,
        newestMtime: Math.max(Number(row.newest), byVersion.get(key)?.newestMtime ?? 0),
      });
    }
    return [...byVersion.values()];
  }

  override async removeVersion(site: string, version: string) {
    safeStorageSegment(site);
    safeVersionId(version);
    await contentTransaction(site, async (q) => {
      await q(`DELETE FROM s3_version_files WHERE site_id=$1 AND version_id=$2`, [site, version]);
      await q("DELETE FROM s3_indexed_versions WHERE site_id=$1 AND version_id=$2", [site, version]);
    });
    await super.removeVersion(site, version);
  }

  override async removeSite(site: string) {
    await contentTransaction(site, async (q) => {
      await this.objects.removeSite(site);
      await q("DELETE FROM s3_indexed_versions WHERE site_id=$1", [site]);
      await q("DELETE FROM s3_pack_leases WHERE site_id=$1", [site]);
      await q("DELETE FROM s3_packs WHERE site_id=$1", [site]);
      await q(`DELETE FROM s3_version_files WHERE site_id=$1`, [site]);
      await q(`DELETE FROM s3_content WHERE site_id=$1`, [site]);
    });
    await super.removeSite(site);
  }
}
