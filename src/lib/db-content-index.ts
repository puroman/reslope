import type { TextKind } from "@reslope/contracts/retrieval";
import { config } from "@/lib/config";
import { first, rbacQuery, transaction } from "@/lib/db";
import type { Row } from "@/lib/metadata-model";
import type { RbacQuery } from "@/lib/rbac-store";

export const CONTENT_EXTRACTOR_VERSION = 3;

export interface ContentIndexPolicy {
  extractorVersion: number;
  textLimit: number;
  artifactLimit: number;
}

export interface ContentFile {
  kind: TextKind;
  path: string;
  hash: string;
  digest: string;
  bytes: number;
  chars: number;
  gate: "text" | "source";
}

export interface ContentText {
  hash: string;
  chars: number;
  truncated: boolean;
  body: string;
  tokens: string;
}

export interface ContentIndexState {
  versionId: string;
  policy: ContentIndexPolicy;
  files: (ContentFile & { textChars: number })[];
}

export interface ContentMetadata {
  title: string;
  description: string;
  tags: string[];
}

export interface ContentIndexWrite {
  siteId: string;
  versionId: string;
  policy: ContentIndexPolicy;
  metadata: ContentMetadata;
  files: ContentFile[];
  texts: ContentText[];
}

export type ContentIndexResult = "written" | "stale" | "retry";

const onPostgres = (sql: string) => config.dbDriver === "postgres" ? sql : "";

export function sameContentPolicy(a: ContentIndexPolicy, b: ContentIndexPolicy): boolean {
  return a.extractorVersion === b.extractorVersion && a.textLimit === b.textLimit && a.artifactLimit === b.artifactLimit;
}

export async function readContentIndex(siteId: string, q: RbacQuery = rbacQuery): Promise<ContentIndexState | null> {
  const rows = await q(`
    SELECT i.version_id, i.extractor_version, i.text_limit, i.artifact_limit, f.*, t.chars AS text_chars
    FROM site_index i LEFT JOIN site_files f ON f.site_id=i.site_id
    LEFT JOIN texts t ON t.hash=f.hash WHERE i.site_id=$1`, [siteId]);
  const first = rows[0];
  if (!first) return null;
  return {
    versionId: String(first.version_id),
    policy: {
      extractorVersion: Number(first.extractor_version),
      textLimit: Number(first.text_limit),
      artifactLimit: Number(first.artifact_limit),
    },
    files: rows.filter(row => row.hash != null).map(toContentFile),
  };
}

function toContentFile(row: Row): ContentIndexState["files"][number] {
  return {
    kind: row.kind as TextKind, path: String(row.path), hash: String(row.hash), digest: String(row.digest),
    bytes: Number(row.bytes), chars: Number(row.chars), gate: row.gate as ContentFile["gate"],
    textChars: Number(row.text_chars),
  };
}

export async function readContentMetadata(siteId: string, q: RbacQuery = rbacQuery): Promise<ContentMetadata | null> {
  const rows = await q(`
    SELECT s.title, d.description, t.tag FROM sites s
    LEFT JOIN site_details d ON d.site_id=s.id LEFT JOIN site_tags t ON t.site_id=s.id
    WHERE s.id=$1 AND s.deleted_at IS NULL`, [siteId]);
  if (!rows.length) return null;
  return {
    title: String(rows[0].title),
    description: String(rows[0].description ?? ""),
    tags: rows.flatMap(row => row.tag == null ? [] : [String(row.tag)]).sort(),
  };
}

export async function invalidateContentMetadata(q: RbacQuery, siteId: string): Promise<void> {
  await q("UPDATE site_index SET indexed_at=0 WHERE site_id=$1", [siteId]);
}

export function getContentTextInfo(hash: string): Promise<{ chars: number } | null> {
  return first(row => ({ chars: Number(row.chars) }), "SELECT chars FROM texts WHERE hash=$1", hash);
}

export function getContentTextBody(hash: string): Promise<string | null> {
  return first(row => String(row.body), "SELECT body FROM texts WHERE hash=$1", hash);
}

function fileKey(file: ContentFile): string {
  return JSON.stringify([file.kind, file.path]);
}

async function insertText(q: RbacQuery, version: number, text: ContentText): Promise<void> {
  const params = [text.hash, version, text.chars, Number(text.truncated), text.body];
  if (config.dbDriver === "postgres") {
    await q(`INSERT INTO texts(hash, extractor_version, chars, truncated, body, tokens)
      VALUES($1,$2,$3,$4,$5,array_to_tsvector(string_to_array($6, ' '))) ON CONFLICT (hash) DO NOTHING`,
    [...params, text.tokens]);
    return;
  }
  const [inserted] = await q(`INSERT INTO texts(hash, extractor_version, chars, truncated, body)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT (hash) DO NOTHING RETURNING rowid`, params);
  if (inserted) {
    await q(`INSERT INTO texts_fts(rowid,tokens) VALUES($1,$2)`, [Number(inserted.rowid), text.tokens]);
  }
}

export function writeContentIndex(write: ContentIndexWrite): Promise<ContentIndexResult> {
  return transaction(q => replaceContentIndex(q, write));
}

/** Part of the caller's transaction. */
export async function replaceContentIndex(q: RbacQuery, write: ContentIndexWrite): Promise<ContentIndexResult> {
  const { siteId, versionId, policy } = write;
  const [site] = await q(`SELECT current_version_id, deleted_at FROM sites WHERE id=$1 ${onPostgres("FOR UPDATE")}`, [siteId]);
  if (!site || site.deleted_at != null || site.current_version_id !== versionId) return "stale";
  if (JSON.stringify(await readContentMetadata(siteId, q)) !== JSON.stringify(write.metadata)) return "retry";

  const current = await readContentIndex(siteId, q);
  if (current && current.policy.extractorVersion > policy.extractorVersion) return "stale";
  const referenced = new Set(current?.files.map(file => file.hash));

  const fresh = new Map(write.texts.map(text => [text.hash, text]));
  const hashes = [...new Set(write.files.map(file => file.hash))].sort();
  for (const hash of hashes) {
    if (referenced.has(hash)) continue; // The locked site already pins these texts.
    const text = fresh.get(hash);
    if (text) await insertText(q, policy.extractorVersion, text);
    const [found] = await q(`SELECT hash FROM texts WHERE hash=$1 ${onPostgres("FOR KEY SHARE")}`, [hash]);
    if (!found) return "retry";
  }

  const previous = new Map(current?.files.map(file => [fileKey(file), file]));
  for (const file of write.files) {
    const key = fileKey(file);
    const old = previous.get(key);
    previous.delete(key);
    if (old?.hash === file.hash && old.bytes === file.bytes && old.chars === file.chars && old.gate === file.gate) continue;
    await q(`INSERT INTO site_files(site_id,kind,path,hash,digest,bytes,chars,gate)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (site_id,kind,path) DO UPDATE SET
        hash=excluded.hash, digest=excluded.digest, bytes=excluded.bytes, chars=excluded.chars, gate=excluded.gate`,
    [siteId, file.kind, file.path, file.hash, file.digest, file.bytes, file.chars, file.gate]);
  }
  for (const old of previous.values()) {
    if (old.kind === "file" || old.kind === "meta") {
      await q("DELETE FROM site_files WHERE site_id=$1 AND kind=$2 AND path=$3", [siteId, old.kind, old.path]);
    }
  }
  await q(`INSERT INTO site_index(site_id,version_id,extractor_version,indexed_at,text_limit,artifact_limit)
    VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT (site_id) DO UPDATE SET version_id=excluded.version_id, extractor_version=excluded.extractor_version,
      indexed_at=excluded.indexed_at, text_limit=excluded.text_limit, artifact_limit=excluded.artifact_limit`,
  [siteId, versionId, policy.extractorVersion, Date.now(), policy.textLimit, policy.artifactLimit]);
  return "written";
}

export async function listSitesNeedingContentIndex(policy: ContentIndexPolicy, limit: number, exclude: readonly string[]): Promise<{ siteId: string; versionId: string }[]> {
  const rows = await rbacQuery(`
    SELECT s.id, s.current_version_id FROM sites s LEFT JOIN site_index i ON i.site_id=s.id
    WHERE s.deleted_at IS NULL AND s.current_version_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=s.tenant_id AND t.disabled_at IS NULL)
      AND (i.site_id IS NULL OR i.version_id<>s.current_version_id OR i.indexed_at=0
        OR i.extractor_version<$1 OR i.text_limit<>$2 OR i.artifact_limit<>$3
        OR EXISTS (SELECT 1 FROM site_files f JOIN texts t ON t.hash=f.hash WHERE f.site_id=s.id AND f.chars<t.chars))
      ${exclude.length ? `AND s.id NOT IN (${exclude.map((_, i) => `$${i + 5}`).join(",")})` : ""}
    ORDER BY s.updated_at DESC, s.id LIMIT $4`, [policy.extractorVersion, policy.textLimit, policy.artifactLimit, limit, ...exclude]);
  return rows.map(row => ({ siteId: String(row.id), versionId: String(row.current_version_id) }));
}

export function pruneContentTexts(limit: number): Promise<number> {
  return transaction(async q => {
    const candidates = await q(`SELECT t.hash FROM texts t
      WHERE NOT EXISTS (SELECT 1 FROM site_files f WHERE f.hash=t.hash)
      ORDER BY t.hash LIMIT $1 ${onPostgres("FOR UPDATE OF t SKIP LOCKED")}`, [limit]);
    if (!candidates.length) return 0;
    return (await q(`DELETE FROM texts WHERE hash IN (${candidates.map((_, i) => `$${i + 1}`).join(",")})
      AND NOT EXISTS (SELECT 1 FROM site_files f WHERE f.hash=texts.hash) RETURNING hash`,
    candidates.map(row => String(row.hash)))).length;
  });
}
