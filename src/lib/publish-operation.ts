import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { previousApiPath } from "@reslope/contracts/api-paths";
import type { PatchAnswer } from "@reslope/contracts/retrieval";
import { errorResponse, json, readBodyWithinUploadLimit } from "@/lib/api-http";
import { appPath, localPath, requestPath } from "@/lib/app-path";
import { publicationDataGuidance } from "@/lib/application/publication-data-hints";
import { assertCanCreate, assertPresentedBearerAlive } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { toSite, toVersion } from "@/lib/metadata-model";
import { packageJobContext, recordPackageJobResult } from "@/lib/package-job-context";
import {
  assertOperationKey, claimOperation, completeOperation, findOperation, OperationError, releaseOperation, REOPENED, type Attempt,
} from "@/lib/publishing/operations";
import { anonymousExpiresAt } from "@/lib/quota";
import { checkRateLimit, withRateLimitChecked } from "@/lib/ratelimit";
import type { RbacQuery } from "@/lib/rbac-store";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { ownerKeyFor } from "@/lib/upload-session";
import { versionCapabilities } from "@/lib/version-capabilities";

export { OperationError };

/** Package jobs store this, so an upload that is processed later still answers the request that sent it. */
export type ActiveOperation = Attempt & { status: number; edit: boolean; patchLocations?: PatchAnswer["edits"] };
const active = new AsyncLocalStorage<ActiveOperation>();

export const currentPublishOperation = () => active.getStore();

export function withBackgroundOperation<T>(operation: ActiveOperation | undefined, work: () => Promise<T>): Promise<T> {
  return operation ? active.run(operation, work) : work();
}

export function withPatchLocations<T>(patchLocations: PatchAnswer["edits"] | undefined, work: () => Promise<T>): Promise<T> {
  const operation = active.getStore();
  return withBackgroundOperation(operation && patchLocations && { ...operation, patchLocations }, work);
}

const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

export const operationId = (owner: string, key: string) => sha256(`${owner}\n${key}`);

/** The CLI advances its generation after a 404, but starts at zero again if it loses its journal.
 * After cancellation both must claim the same operation. Never redirect an existing receipt. */
export async function publicationId(owner: string, key: string) {
  const id = operationId(owner, key), cli = /^([a-f0-9]{64}:commit:)[1-9]\d*$/.exec(key);
  if (!cli) return id;
  const first = operationId(owner, cli[1] + "0");
  const [row] = await rbacQuery(`SELECT id FROM publish_operations WHERE owner_key=$1 AND id=$2 AND fingerprint LIKE $4
    AND NOT EXISTS (SELECT 1 FROM publish_operations WHERE id=$3)`, [owner, first, id, REOPENED + "%"]);
  return row ? first : id;
}

export async function operationOwner(request: Request): Promise<string> {
  await assertPresentedBearerAlive(request, await resolveSession(request));
  const owner = await ownerKeyFor(request);
  if (owner) return owner;
  throw new OperationError("Idempotent publishing requires a signed-in identity or an existing anonymous cookie", "identity_required", 400);
}

export async function recordOperationResult(q: RbacQuery, answer: unknown): Promise<void> {
  const operation = active.getStore();
  if (operation) await completeOperation(q, operation, operation.status, answer);
}

/** Saves the answer of a publication in the transaction that publishes it. */
export async function recordPublishedVersion(q: RbacQuery, siteId: string, versionId: string, created = false): Promise<void> {
  const operation = active.getStore();
  if (!operation && !packageJobContext.getStore()) return;
  const [siteRow] = await q("SELECT * FROM sites WHERE id=$1", [siteId]);
  const [versionRow] = await q("SELECT * FROM versions WHERE id=$1", [versionId]);
  const site = toSite(siteRow), version = toVersion(versionRow);
  const answer = {
    slug: site.slug, url: `/s/${site.slug}`, title: site.title, kind: site.kind, versionId,
    ...(created && { visibility: site.visibility }),
    ...versionCapabilities(version.capabilities),
    ...(operation?.edit ? { version } : { officialVersionId: site.officialVersionId, officialRevision: site.officialRevision }),
    ...(created && !site.ownerId && site.editToken && { editToken: site.editToken }),
    ...(!operation?.edit && { expiresAt: anonymousExpiresAt(site) }),
  };
  await recordPackageJobResult(q, answer);
  const edits = operation?.patchLocations;
  await recordOperationResult(q, edits ? { slug: site.slug, versionId, edits } : answer);
}

/** Multipart boundaries differ between retries, so a form counts by its fields and file contents. */
async function contentDigest(type: string, bytes: Uint8Array): Promise<string> {
  if (!type.includes("multipart/form-data")) return sha256(bytes);
  const form = await new Response(Buffer.from(bytes), { headers: { "content-type": type } }).formData();
  const fields = await Promise.all([...form].map(async ([name, value]) =>
    [name, typeof value === "string" ? value : [value.name, sha256(new Uint8Array(await value.arrayBuffer()))]]));
  return sha256(JSON.stringify(fields));
}

async function requestDigest(request: Request, url: URL, bytes: Uint8Array): Promise<string> {
  const type = request.headers.get("content-type");
  const [input, tenant, share] = ["operation-input", "tenant", "share"].map(name => request.headers.get("x-artifact-" + name));
  // Stored with each operation: another order, format or address here would refuse retries that span an upgrade.
  const address = appPath(previousApiPath(localPath(url.pathname)));
  return sha256(JSON.stringify([
    request.method, address, url.search, type?.split(";", 1)[0], input, tenant, share, await contentDigest(type ?? "", bytes),
  ]));
}

/** A keyed request is refused before its key is taken when it could not publish anyway. */
async function assertMayPublish(request: Request, path: string): Promise<void> {
  const slug = /^\/api\/v1\/artifacts\/([^/]+)\/(?:edit|versions)$/.exec(path)?.[1];
  const site = slug ? await getSiteBySlug(decodeURIComponent(slug)) : null;
  if (slug && !site) throw new OperationError("Site not found", "site_not_found", 404);
  if (site) await requirePermission(request, site, "site.content.edit", undefined, false);
  if (path === "/api/v1/artifacts") await assertCanCreate(request);
  await assertMutationOrigin(request, site ?? undefined);
}

/** A queued package job finishes the attempt itself, so its lease has to stay. */
async function releaseUnlessQueued(owner: string, attempt: Attempt): Promise<void> {
  await rbacTransaction(async q => {
    if (!await operationUpload(q, owner, attempt)) await releaseOperation(q, attempt);
  });
}

export async function operationUpload(q: RbacQuery, owner: string, { id, lease }: Attempt) {
  const jobs = await q("SELECT version_id,state,retryable,payload FROM package_jobs WHERE owner_key=$1 AND expires_at>$2", [owner, Date.now()]);
  for (const job of jobs) {
    const { operation } = JSON.parse(String(job.payload)) as { operation?: Attempt };
    if (operation?.id === id && operation.lease === lease)
      return { versionId: job.version_id, status: job.state, retryable: Boolean(job.retryable) };
  }
}

async function publishOnce(request: Request, key: string, run: (request: Request) => Promise<Response>): Promise<Response> {
  assertOperationKey(key);
  checkRateLimit(request);
  const owner = await operationOwner(request);
  const url = new URL(request.url), path = requestPath(request);
  await assertMayPublish(request, path);
  const bytes = new Uint8Array(await (await readBodyWithinUploadLimit(request)).arrayBuffer());
  const attempt = { id: await publicationId(owner, key), lease: randomUUID() };
  const fingerprint = await requestDigest(request, url, bytes);
  const clientFingerprint = request.headers.get("x-artifact-operation-input");
  const saved = await rbacTransaction(q => claimOperation(q, { ...attempt, owner, fingerprint, clientFingerprint }, Date.now()));
  if (saved) return json(await readableOperationResult(request, saved.result), saved.status);

  const headers = new Headers(request.headers);
  headers.delete("content-length");
  const replay = new Request(request.url, { method: request.method, headers, body: Buffer.from(bytes), signal: request.signal });
  const operation = { ...attempt, status: path.startsWith("/api/v1/uploads") ? 201 : 200, edit: url.pathname.endsWith("/edit") };
  let accepted = false;
  try {
    const response = await active.run(operation, () => withRateLimitChecked(() => run(replay)));
    const outcome = await findOperation(rbacQuery, { id: attempt.id, owner }, Date.now);
    accepted = outcome?.state === "completed" || response.status === 202;
    return response;
  } finally {
    if (!accepted) await releaseUnlessQueued(owner, attempt);
  }
}

/** Runs a publication once for each Idempotency-Key and answers a repeat with the saved result. */
export async function withPublishOperation(request: Request, run: (request: Request) => Promise<Response>): Promise<Response> {
  const key = request.headers.get("idempotency-key");
  if (!key) return run(request);
  try {
    return await publishOnce(request, key, run);
  } catch (error) {
    return operationErrorResponse(error);
  }
}

export function operationErrorResponse(error: unknown): Response {
  return error instanceof OperationError ? json({ error: error.message, code: error.code }, error.statusCode) : errorResponse(error);
}

/** What the operation behind this request's key did so far. An older client sent `legacyFingerprint`. */
export async function recoverPublicationOperation(request: Request, legacyFingerprint?: string) {
  const key = request.headers.get("idempotency-key");
  if (!key) return;
  const owner = await operationOwner(request);
  const operation = await findOperation(rbacQuery, { id: await publicationId(owner, key), owner }, Date.now);
  if (!operation) return;
  if (operation.state === "expired") throw new OperationError("Operation recovery expired; inspect the artifact before publishing again", "operation_expired", 410);
  if (operation.cancelled) return;
  const legacy = operation.clientFingerprint !== request.headers.get("x-artifact-operation-input");
  if (legacy && (!legacyFingerprint || operation.clientFingerprint !== legacyFingerprint)) {
    throw new OperationError("The operation key was reused with different publication arguments", "idempotency_conflict");
  }
  return { legacy, result: operation.state === "completed" ? await readableOperationResult(request, operation.result) : undefined };
}

export async function recoverMcpOperation(request: Request) {
  return (await recoverPublicationOperation(request))?.result;
}

/** A saved answer, for a caller who may still read the source of what was published. */
export async function readableOperationResult(request: Request, encoded: unknown): Promise<Record<string, unknown>> {
  const answer = JSON.parse(String(encoded)) as Record<string, unknown>;
  delete answer.publicationEffects;
  if (typeof answer.slug !== "string") return publicationDataGuidance(answer);
  const site = await getSiteBySlug(answer.slug);
  if (!site || site.deletedAt) throw new OperationError("Published artifact is no longer available", "site_not_found", 404);
  await requirePermission(request, site, "site.source.export", undefined, false);
  if (Array.isArray(answer.edits)) return { versionId: answer.versionId, edits: answer.edits };
  answer.url = appPath(`/s/${site.slug}`);
  return publicationDataGuidance(answer);
}
