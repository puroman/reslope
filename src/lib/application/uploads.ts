import { z } from "zod";
import { archiveFormat } from "@reslope/contracts/package-contract";
import { ensureAnonId } from "../anon";
import { errorResponse, json, privateJson, readOptionalJson } from "../api-http";
import { assertCanCreate, assertPresentedBearerAlive } from "../auth";
import { requireVisiblePermission } from "../authz";
import { listOpenUploads } from "../db-uploads";
import { BadRequestError } from "../errors";
import { packagePath } from "../package-directory";
import { withPublishOperation } from "../publish-operation";
import { checkRateLimit } from "../ratelimit";
import { creationTenant } from "../rbac-access";
import { assertMutationOrigin } from "../request-auth";
import { resolveSession } from "../session";
import { getSiteView } from "../sites";
import { createUploadSession, ownerKeyFor, sweepExpiredSessions, UPLOAD_SESSION_TTL_MS } from "../upload-session";
import { withUploadOwner } from "./upload-jobs";
import { uploadSummary } from "./upload-status";

export function GET(request: Request) {
  return withUploadOwner(request, async owner => {
    const sessions = owner ? await listOpenUploads(owner, Date.now() - UPLOAD_SESSION_TTL_MS) : [];
    return privateJson({ uploads: sessions.map(({ upload, parts }) => uploadSummary(upload, parts)) });
  });
}

const bundle = z.object({
  source: z.enum(["folder", "archive"]),
  name: z.string().max(255).optional(),
  directories: z.string().max(1024).array().max(4000).optional(),
});
const text = z.string().optional();
const input = z.object({ slug: text, title: text, package: bundle.optional() });

async function destination(request: Request, slug: string | undefined, packaged: boolean) {
  if (!slug) {
    await assertMutationOrigin(request);
    await assertCanCreate(request);
    const caller = await resolveSession(request);
    const tenant = request.headers.get("x-artifact-tenant");
    return { tenantId: await creationTenant(caller?.userId ?? null, tenant || undefined) };
  }
  const view = await getSiteView(slug);
  if (!view) return null;
  const { site } = view;
  await requireVisiblePermission(request, site, "site.content.edit");
  if (packaged && site.kind !== "folder") throw new BadRequestError("Packages can only replace folder artifacts");
  await assertMutationOrigin(request, site);
  return { siteId: site.id, targetSlug: slug };
}

async function start(request: Request) {
  checkRateLimit(request);
  void sweepExpiredSessions().catch(() => {});
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  const { package: packageOptions, slug, title } = input.parse(await readOptionalJson(request));
  for (const directory of packageOptions?.directories ?? []) packagePath(directory);
  if (packageOptions?.source === "archive") {
    const name = packageOptions.name ?? "";
    if (!archiveFormat(name) || /[\\/\x00-\x1f]/.test(name)) throw new BadRequestError("A ZIP, RAR, 7z, TAR, TAR.GZ or TGZ filename is required");
  }
  const visitor = ensureAnonId(request);
  const ownerKey = await ownerKeyFor(request, visitor.anonId);
  if (!ownerKey) return json({ error: "Could not identify the caller" }, 400);
  const target = await destination(request, slug, !!packageOptions);
  if (!target) return json({ error: "site not found" }, 404);
  const upload = await createUploadSession({ ...target, title, packageOptions, ownerKey });
  const reply = json({ versionId: upload.versionId }, 201);
  if (visitor.cookie) reply.headers.append("set-cookie", visitor.cookie);
  return reply;
}

export const POST = (request: Request) => withPublishOperation(request, current => start(current).catch(errorResponse));
