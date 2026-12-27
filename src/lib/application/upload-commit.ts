import { z } from "zod";
import { anonIdFromRequest } from "@/lib/anon";
import { assertOneAccess, errorResponse, json, parseExpectedVersion, readBodyWithinUploadLimit, versionConflictResponse } from "@/lib/api-http";
import { apiAuditContext } from "@/lib/audit";
import { assertCanCreate, assertPresentedBearerAlive, isAdmin } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { rbacQuery } from "@/lib/db";
import { isGuestUser } from "@/lib/guest";
import { localeFromRequest } from "@/lib/i18n-request";
import { assertExpectedAccess, followedSharing, getSiteSharing, startsPrivate } from "@/lib/main-link";
import { assertStartsPrivate, enqueuePackageJob, packageJobStatus, readablePackageJob } from "@/lib/package-jobs";
import { preparePackage, type PackageProgress } from "@/lib/package-processing";
import { withPublishOperation } from "@/lib/publish-operation";
import { checkRateLimit } from "@/lib/ratelimit";
import { resolveSession } from "@/lib/session";
import { commitUploadedVersion, getSiteView } from "@/lib/sites";
import type { Actor, Session, Site, SiteKind } from "@/lib/types";
import { resolveUploadTarget } from "@/lib/upload";
import {
  assertUploadComplete, claimUpload, completeUploadSession, discardUploadSession, getUploadSession, ownerKeyFor, type UploadSession,
} from "@/lib/upload-session";
import { refusesContent } from "@/lib/uploads";
import { capabilityField } from "@/lib/version-capabilities";
import { PACKAGE_ENTRY } from "@reslope/contracts/package-contract";
import { publicationDataGuidance } from "./publication-data-hints";
import { publicationPlan } from "./publication-plan";
import { accessLevels, applySiteVisibility } from "./sharing";
import { archiveParts, assembleArchive } from "./staged-upload";
import { assertSameWorkspace, assertUploadOrigin, uploadGone } from "./upload-access";

const commitBody = z.object({
  title: z.string().optional(), official: z.boolean().optional(), draft: z.boolean().optional(),
  capabilities: capabilityField, visibility: accessLevels.optional(),
});
interface Commit { body: z.infer<typeof commitBody>; expectedVersionId?: string; siteKind?: SiteKind; session: Session | null }

export async function POST(request: Request, context: { params: Promise<{ versionId: string }> }): Promise<Response> {
  const { versionId } = await context.params;
  return withPublishOperation(request, received => commitUpload(received, versionId));
}

/** `progress` is given when a worker commits a package in the background. */
export async function commitUpload(request: Request, versionId: string, progress?: PackageProgress): Promise<Response> {
  try {
    if (!progress) checkRateLimit(request);
    const caller = await resolveSession(request);
    await assertPresentedBearerAlive(request, caller);
    const readBody = async () => {
      const text = await (await readBodyWithinUploadLimit(request)).text(), body = commitBody.parse(text ? JSON.parse(text) : {});
      assertOneAccess(request, body.visibility);
      return body;
    };
    const owner = await ownerKeyFor(request);
    const job = progress ? null : await packageJobStatus(versionId, owner);
    if (job && startsPrivate(request, caller?.userId, job.targetSlug === null)) {
      await readBody();
      await assertStartsPrivate(versionId, owner);
    }
    if (job) return json(await readablePackageJob(request, job), job.status === "completed" ? 200 : 202);
    const upload = await getUploadSession(versionId, owner);
    if (!upload) throw uploadGone();
    await assertUploadOrigin(request, upload);
    assertSameWorkspace(request, upload);
    if (!upload.files.length && !upload.packageOptions?.directories?.length && !await archiveParts(upload)) return json({ error: "No files have been uploaded yet" }, 400);

    const expected = parseExpectedVersion(request);
    if (expected.rejection) return expected.rejection;
    const body = await readBody();
    if (body.draft !== undefined && upload.targetSlug) return json({ error: "Set Draft through the lifecycle endpoint when updating an artifact" }, 400);
    if (body.visibility && new URL(request.url).searchParams.has("expected_access")) return json({ error: "Send either visibility or expected_access" }, 400);
    if (body.draft && body.official) return json({ error: "Draft and Official cannot be set together" }, 400);
    let target: Site | undefined;
    if (upload.targetSlug) {
      const site = (await getSiteView(upload.targetSlug))?.site;
      if (!site) return json({ error: "site not found" }, 404);
      await requirePermission(request, site, "site.content.edit");
      if (body.official) await requirePermission(request, site, "site.version.official.manage", undefined, false);
      if (upload.packageOptions && site.kind !== "folder") return json({ error: "Packages can only replace folder artifacts" }, 400);
      target = site;
    } else await assertCanCreate(request);
    // The body can take long to arrive, and the sign-in can end meanwhile.
    const session = await resolveSession(request);
    await assertPresentedBearerAlive(request, session);
    startsPrivate(request, session?.userId, !target);
    if (!progress && upload.packageOptions && new URL(request.url).searchParams.get("async") === "1") {
      // The job checks this again. Here the person still waits for the answer.
      if (target) await assertExpectedAccess(request, null, () => getSiteSharing(target));
      else if (session && !await isGuestUser(session.userId)) {
        const { siteId: id, tenantId = "" } = upload;
        await assertExpectedAccess(request, tenantId, () => followedSharing(rbacQuery, { id, tenantId, ownerId: session.userId }));
      }
      return json(await enqueuePackageJob(request, upload, body), 202);
    }
    const commit: Commit = { body, siteKind: target?.kind, session, expectedVersionId: expected.value };
    return json(await claimUpload(upload, () => publishUpload(request, upload, commit, progress)), 201);
  } catch (error) {
    const { statusCode, currentVersionId } = error as { statusCode?: number; currentVersionId?: string };
    return statusCode === 409 && currentVersionId ? versionConflictResponse(currentVersionId) : errorResponse(error);
  }
}

async function publishUpload(request: Request, upload: UploadSession, commit: Commit, progress?: PackageProgress) {
  const saved = await saveVersion(request, upload, commit, progress).catch(async error => {
    // A repeated request with a key must find the same upload, and a package may fit once its limits change.
    if (!upload.packageOptions && !request.headers.has("idempotency-key") && refusesContent(error)) {
      await discardUploadSession(upload.versionId).catch(reason => console.error("[upload] session cleanup", reason));
    }
    throw error;
  });
  // The version is live. From here on nothing may look like a failed publication.
  await completeUploadSession(upload.versionId).catch(error => console.error("[upload] session cleanup", error));
  const result = progress ? saved : await publicationDataGuidance(saved), { visibility } = commit.body;
  if (!visibility || publicationPlan.getStore()?.visibility !== undefined) return result;
  try {
    return { ...result, ...await applySiteVisibility(request, saved.slug, visibility), accessApplied: true };
  } catch (error) {
    console.error("[upload] requested visibility", error);
    return { ...result, accessApplied: true, visibilityError: `${(error as Error).message}. The content was saved; retry only the visibility change, never republish.` };
  }
}

async function saveVersion(request: Request, upload: UploadSession, { body, expectedVersionId, siteKind, session }: Commit, progress?: PackageProgress) {
  const { title = upload.title ?? undefined, official, draft, capabilities } = body;
  const input = { session: upload, title, official, draft, capabilities, expectedVersionId, ctx: apiAuditContext(request, actorOf(request, session)) };
  if (upload.packageOptions) {
    await assembleArchive(upload, progress);
    const packageMeta = await preparePackage(upload, localeFromRequest(request), progress);
    return commitUploadedVersion(request, { ...input, entry: PACKAGE_ENTRY, packageMeta });
  }
  await assertUploadComplete(upload);
  return commitUploadedVersion(request, { ...input, ...resolveUploadTarget(upload.files.map(file => file.relpath), siteKind) });
}

function actorOf(request: Request, session: Session | null): Actor {
  if (isAdmin(request)) return { kind: "admin", userId: null, anonId: null };
  const anonId = anonIdFromRequest(request);
  return session ? { kind: "user", userId: session.userId, anonId } : { kind: "anon", userId: null, anonId };
}
