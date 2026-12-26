import { DATA_BATCH_MAX_BYTES } from "@reslope/contracts/artifact-data";
import { z } from "zod";
import { ensureAnonId } from "@/lib/anon";
import { errorResponse, json, privateJson, readBodyWithinUploadLimit, readOptionalJson } from "@/lib/api-http";
import { recordSourceTaken } from "@/lib/application/source-export";
import { projectStatus } from "@/lib/artifact-status";
import { apiAuditContext } from "@/lib/audit";
import { assertCanCreate, assertPresentedBearerAlive, EditForbiddenError } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { resolveActor, resolveViewer } from "@/lib/authz";
import { DocumentEngineError } from "@/lib/data/engine";
import { canManageDataCopy, dataCopyAllowed, DataCopyDisabledError, inspectForkData, stageForkData } from "@/lib/data/fork";
import { ArtifactDataUnavailableError } from "@/lib/data/store";
import { rbacTransaction } from "@/lib/db";
import { getSiteBySlug } from "@/lib/db-sites";
import { toSite } from "@/lib/metadata-model";
import { checkRateLimit } from "@/lib/ratelimit";
import { recordRbacAudit } from "@/lib/rbac-access";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { readableForkVersion } from "@/lib/share";
import { forkSite, siteUrl } from "@/lib/sites";
import { auditor } from "@/lib/token-powers";
import type { Session, Site } from "@/lib/types";

type Context = { params: Promise<{ slug: string }> };

const versionId = z.string().min(1).max(200).optional();
const forkBody = z.strictObject({
  data: z.enum(["empty", "copy"]).default("empty"),
  /** The version whose data schema the copy follows. */
  version_id: versionId,
  source_version_id: versionId,
});
const settingsBody = z.strictObject({ allowCopy: z.boolean() });
const SITE_MISSING = { error: "site not found" };

function failure(error: unknown): Response {
  if (error instanceof DataCopyDisabledError) return privateJson({ error: error.message, code: "data_copy_disabled" }, 403);
  const status = error instanceof ArtifactDataUnavailableError ? 503
    : error instanceof DocumentEngineError && error.code === "quota_exceeded" ? 413 : null;
  if (!status) return errorResponse(error);
  const { message, code } = error as ArtifactDataUnavailableError | DocumentEngineError;
  return privateJson({ error: message, code }, status);
}

const answer = (work: (request: Request, slug: string) => Promise<Response>) => async (request: Request, { params }: Context): Promise<Response> => {
  try {
    checkRateLimit(request);
    return await work(request, (await params).slug);
  } catch (error) {
    return failure(error);
  }
};

export const GET = answer(async (request, slug) => {
  const session = await resolveSession(request, { readOnly: true });
  await assertPresentedBearerAlive(request, session);
  const site = await getSiteBySlug(slug);
  const query = new URL(request.url).searchParams;
  const requested = versionId.parse(query.get("source_version_id") ?? undefined);
  const schemaVersion = versionId.parse(query.get("version_id") ?? undefined);
  const source = site && await readableForkVersion(request, site, session, requested);
  if (!site || !source) return privateJson(SITE_MISSING, 404);
  const data = await inspectForkData(request, site, schemaVersion ?? source);
  // Counting the data takes time, and access can end meanwhile.
  if (!await readableForkVersion(request, site, session, source)) return privateJson(SITE_MISSING, 404);
  const manages = await canManageDataCopy(request, site, session);
  return privateJson({ data, ...(manages && { allowCopy: await dataCopyAllowed(site.id) }) });
});

async function assertManagesDataCopy(request: Request, site: Site | null, session: Session | null): Promise<void> {
  if (site && await canManageDataCopy(request, site, session)) return;
  throw new EditForbiddenError("Only the owner can change data copy settings.");
}

export const PATCH = answer(async (request, slug) => {
  const site = await getSiteBySlug(slug);
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  if (!site || !await readableForkVersion(request, site, session)) return privateJson(SITE_MISSING, 404);
  await assertMutationOrigin(request, site);
  await assertManagesDataCopy(request, site, session);
  const { allowCopy } = settingsBody.parse(await (await readBodyWithinUploadLimit(request, DATA_BATCH_MAX_BYTES)).json());
  await rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const [row] = await q("SELECT * FROM sites WHERE id=$1 AND deleted_at IS NULL", [site.id]);
    await assertManagesDataCopy(request, row ? toSite(row) : null, session);
    const [changed] = await q(
      "UPDATE sites SET data_copy_allowed=($1=1) WHERE id=$2 AND deleted_at IS NULL AND data_copy_allowed<>($1=1) RETURNING tenant_id",
      [Number(allowCopy), site.id],
    );
    if (!changed) return;
    await recordRbacAudit(q, String(changed.tenant_id), auditor(session), "site.data.copy_policy.change", site.id, JSON.stringify({ allowCopy }));
  });
  return privateJson({ allowCopy });
});

export const POST = answer(async (request, slug) => {
  await assertCanCreate(request);
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  const input = forkBody.parse(await readOptionalJson(await readBodyWithinUploadLimit(request, DATA_BATCH_MAX_BYTES)));
  const site = await getSiteBySlug(slug);
  const source = site && await readableForkVersion(request, site, session, input.source_version_id);
  if (!site || !source) return json(SITE_MISSING, 404);
  await assertMutationOrigin(request, site);
  await recordSourceTaken(request, site, session);

  const { anonId, cookie } = ensureAnonId(request);
  const actor = resolveActor({ ...resolveViewer(request, session), anonId });
  const owner = { tenantId: request.headers.get("x-artifact-tenant") || undefined, ...(session ? { ownerId: session.userId } : { anonOwnerId: anonId }) };
  const copyData = input.data === "copy"
    ? (from: Site, siteId: string) => stageForkData(request, from, siteId, input.version_id ?? source) : undefined;
  const forked = await forkSite(slug, owner, apiAuditContext(request, actor), site.currentVersionId, copyData, source);
  if (!forked) return json(SITE_MISSING, 404);
  const { site: copy, version } = forked;
  const response = privateJson({
    slug: copy.slug, status: await projectStatus(request, copy, session, version.id),
    url: siteUrl(copy.slug), title: copy.title, kind: copy.kind,
    ...(!copy.ownerId && { editToken: copy.editToken }),
  });
  if (cookie) response.headers.append("set-cookie", cookie);
  return response;
});
