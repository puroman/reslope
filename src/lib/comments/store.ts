import { createHmac, randomBytes } from "node:crypto";
import { rbacQuery } from "@/lib/db";
import { createId } from "@/lib/metadata-model";
import { selectThreads } from "@/lib/discussions/model";
import type { RbacQuery } from "@/lib/rbac-store";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
export { fail } from "@/lib/discussions/model";

export async function loadThread(id: string, q: RbacQuery = rbacQuery) {
  return (await selectThreads(q, "WHERE t.id=$1", [id]))[0] ?? null;
}

/** Reads a value that the first caller creates. Concurrent first callers all get the same one. */
async function once(q: RbacQuery, select: string, params: (string | null)[], create: () => Promise<unknown>) {
  let [row] = await q(select, params);
  if (!row) {
    await create();
    [row] = await q(select, params);
  }
  return row;
}

/** The discussion of one version through one entrance. */
export async function ensureSpace(q: RbacQuery, { siteId, versionId, entry }: CommentScope): Promise<string> {
  const shareId = entry.kind === "share" ? entry.shareId : null;
  const row = await once(q, "SELECT id FROM comment_spaces WHERE site_id=$1 AND version_id=$2 AND (share_id=$3 OR (share_id IS NULL AND $3 IS NULL))", [siteId, versionId, shareId],
    () => q("INSERT INTO comment_spaces(id,site_id,version_id,kind,share_id,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",
      [createId("csp"), siteId, versionId, entry.kind, shareId, Date.now()]));
  return String(row.id);
}

export const createFingerprintCache = (): { secret?: Promise<string> } => ({});

async function fingerprintSecret(q: RbacQuery): Promise<string> {
  const row = await once(q, "SELECT secret FROM comment_secrets WHERE id='fingerprint'", [],
    () => q("INSERT INTO comment_secrets(id,secret) VALUES('fingerprint',$1) ON CONFLICT(id) DO NOTHING", [randomBytes(32).toString("hex")]));
  return String(row.secret);
}

/** Recognises a repeated request without keeping its content. */
export async function fingerprint(q: RbacQuery, value: unknown, cache = createFingerprintCache()): Promise<string> {
  const secret = await (cache.secret ??= fingerprintSecret(q));
  return createHmac("sha256", secret).update(JSON.stringify(value)).digest("hex");
}

/** The fingerprint from before formats, images and mentions existed. Undefined for a request that uses one of them. */
export async function legacyCommentFingerprint(q: RbacQuery, value: Record<string, unknown>): Promise<string | undefined> {
  const { bodyFormat = "plain", attachmentIds = [], mentions = [], ...legacy } = value;
  const used = bodyFormat !== "plain" || [attachmentIds, mentions].some(list => !Array.isArray(list) || list.length);
  return used ? undefined : fingerprint(q, legacy);
}
