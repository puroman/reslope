import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { anonIdFromRequest } from "@/lib/anon";
import { isAdmin } from "@/lib/auth";
import { limits } from "@/lib/config";
import { sha256hex } from "@/lib/crypto";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getVersion } from "@/lib/db-sites";
import {
  compareUploadSessionFiles, deleteUploadSession, findUpload, listUploadSessionsBefore, listUploadSessionsForTarget,
} from "@/lib/db-uploads";
import { createId, type UploadSessionRow } from "@/lib/metadata-model";
import { packageJobContext } from "@/lib/package-job-context";
import { recordOperationResult } from "@/lib/publish-operation";
import type { RbacQuery } from "@/lib/rbac-store";
import { resolveSession } from "@/lib/session";
import { getPublisher } from "@/lib/storage";
import { assertComplete, assertProjectSize, uploadBusy, uploads, type Claim } from "@/lib/uploads";

export { UPLOAD_TTL_MS as UPLOAD_SESSION_TTL_MS } from "@/lib/uploads";
export type UploadSession = UploadSessionRow;

const LEASE_MS = 45_000;
const activeClaim = new AsyncLocalStorage<{ versionId: string; lease: string }>();
const leaseOn = (versionId: string) => {
  const active = activeClaim.getStore();
  return active?.versionId === versionId ? active.lease : "";
};

async function claim(versionId: string): Promise<Claim | null> {
  const lease = randomUUID(), now = Date.now();
  const rows = await rbacQuery("UPDATE upload_sessions SET package_lease=$1,package_lease_until=$2 WHERE version_id=$3 AND (package_lease IS NULL OR package_lease_until<$4) AND ($5=1 OR NOT EXISTS (SELECT 1 FROM package_jobs j WHERE j.version_id=upload_sessions.version_id)) RETURNING version_id", [lease, now + LEASE_MS, versionId, now, packageJobContext.getStore() ? 1 : 0]);
  if (!rows.length) return null;
  const heartbeat = setInterval(() => { void rbacQuery("UPDATE upload_sessions SET package_lease_until=$1 WHERE version_id=$2 AND package_lease=$3", [Date.now() + LEASE_MS, versionId, lease]).catch(() => {}); }, 10_000);
  heartbeat.unref();
  return {
    run: work => activeClaim.run({ versionId, lease }, work),
    async release() {
      clearInterval(heartbeat);
      // The work is done either way, and an unreleased lease runs out.
      await rbacQuery("UPDATE upload_sessions SET package_lease=NULL,package_lease_until=NULL WHERE version_id=$1 AND package_lease=$2", [versionId, lease])
        .catch(error => console.error("[upload] lease was not released", error));
    },
  };
}

/** Inside the publication transaction: a commit that lost its claim must not go live, its files may be gone. */
export async function assertUploadClaim(q: RbacQuery): Promise<void> {
  const active = activeClaim.getStore();
  if (!active) return;
  const rows = await q("SELECT version_id FROM upload_sessions WHERE version_id=$1 AND package_lease=$2 AND package_lease_until>$3", [active.versionId, active.lease, Date.now()]);
  if (!rows.length) throw uploadBusy();
}

export const {
  open: getUploadSession, assertRoom: assertSessionRoom, begin: beginUploadedFile, admit: admitUploadedFile, record: recordUploadedFile,
  claim: claimUpload, discard: discardUploadSession, complete: completeUploadSession, sweep: sweepExpiredSessions,
} = uploads<UploadSession>({
  limits,
  claim,
  find: id => findUpload(id, leaseOn(id)),
  openedBefore: time => listUploadSessionsBefore(time),
  parts: upload => listUploadSessionsForTarget(`mcp-parts:${upload.ownerKey}`, upload.versionId),
  isPublished: async id => Boolean(await getVersion(id)),
  swapReceipts: (id, before, after) => compareUploadSessionFiles(id, before, after),
  // The transaction waits for a commit that is still in flight.
  forgetIfFree: id => rbacTransaction(async q => {
    const now = Date.now(), [upload] = await q(`DELETE FROM upload_sessions
      WHERE version_id=$1 AND (package_lease IS NULL OR package_lease_until<$2 OR package_lease=$3) RETURNING owner_key`, [id, now, leaseOn(id)]);
    // If nothing is left under this ID, a repeated opening has to start a new upload. Only an opening saves this exact answer.
    // The parts of a file have no key. The time only keeps the search short.
    if (upload && !String(upload.owner_key).startsWith("mcp-parts:")) {
      await q(`DELETE FROM publish_operations WHERE expires_at>=$3 AND owner_key=$1 AND state='completed' AND http_status=201 AND result=$2
        AND NOT EXISTS (SELECT 1 FROM versions WHERE id=$4) AND NOT EXISTS (SELECT 1 FROM package_jobs WHERE version_id=$4)`,
      [String(upload.owner_key), JSON.stringify({ versionId: id }), now, id]);
    }
    return !!upload;
  }),
  forget: id => deleteUploadSession(id),
  removeFiles: upload => getPublisher().removeVersion(upload.siteId, upload.versionId),
});

/** For a website upload. A PDF gets its reader page during the commit, so a retry finds one without a receipt. */
export async function assertUploadComplete({ siteId, versionId, files }: UploadSession): Promise<void> {
  const document = files.length === 1 && /\.pdf$/i.test(files[0].relpath);
  const stored = await getPublisher().list(siteId, versionId);
  try {
    assertComplete(files, document ? stored.filter(path => path !== "index.html") : stored);
  } catch (error) {
    // Two files that arrive together can both fit alone. No retry helps when the tree is too big.
    assertProjectSize((await getPublisher().measureVersion(siteId, versionId)).byteSize, limits.maxBytes);
    throw error;
  }
}

export async function ownerKeyFor(request: Request, anonId?: string | null): Promise<string | null> {
  if (isAdmin(request)) return `operator:${sha256hex(request.headers.get("authorization")!.trim())}`;
  const session = await resolveSession(request);
  if (session?.userId) return `u:${session.userId}`;
  const anon = anonId ?? anonIdFromRequest(request);
  return anon ? `a:${anon}` : null;
}

export async function createUploadSession(input: Pick<UploadSession, "ownerKey" | "packageOptions" | "tenantId" | "targetSlug" | "title"> & { siteId?: string }): Promise<UploadSession> {
  const session: UploadSession = { ...input, versionId: createId("ver"), siteId: input.siteId ?? createId("site"), files: [], createdAt: Date.now() };
  await rbacTransaction(async q => {
    await q("INSERT INTO upload_sessions(version_id,site_id,target_slug,title,owner_key,files,created_at,tenant_id,package_options) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)", [session.versionId, session.siteId, session.targetSlug ?? null, session.title ?? null, session.ownerKey, "[]", session.createdAt, session.tenantId ?? null, session.packageOptions ? JSON.stringify(session.packageOptions) : null]);
    await recordOperationResult(q, { versionId: session.versionId });
  });
  return session;
}

export async function resetUploadSessionsForTests(): Promise<void> {
  for (const session of await listUploadSessionsBefore(Number.MAX_SAFE_INTEGER)) await discardUploadSession(session.versionId);
}
