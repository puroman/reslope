import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { actionRunRequest } from "@reslope/contracts/artifact-actions";
import {
  DATA_BATCH_MAX_BYTES, parseCollectionPath, parseDocumentPath,
} from "@reslope/contracts/artifact-data";
import {
  dataPageWriteHeader, dataPageWriteRequest, dataReadRequest, dataRequestLevel, dataRestoreRequest, dataRuntimeRequest, dataWriteRequest, personalDataRequest, runtimePublishRequest,
  type ArtifactDataCollection, type ArtifactDataDescription, type ArtifactDataGet,
  type ArtifactDataPage, type ArtifactDataProfiles, type ArtifactDataRestore, type ArtifactDataSnapshots, type ArtifactDataWrite,
} from "@reslope/contracts/artifact-data-http";
import { dataRuntimeProtocol, type RuntimePermissionMap, type RuntimeRoles } from "@reslope/contracts/artifact-data-runtime";
import { allowsArtifactPublish, declaresArtifact, declaresComments, declaresDownloads, type DataLevel } from "@reslope/contracts/capabilities";
import { z } from "zod";
import { errorResponse, privateJson, PayloadTooLargeError, readBodyWithinUploadLimit } from "@/lib/api-http";
import { checkConnectorRunLimit, runConnector } from "@/lib/application/connector-runner";
import { recordCollections, recordDocuments, withRecords, writeRecords, writesRecords } from "@/lib/application/hosted-sites/data-bridge";
import { connectorRunResponse } from "@/lib/application/site-connectors";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { connectorStatus, readSiteConnectors } from "@/lib/site-connectors";
import { apiAuditContext } from "@/lib/audit";
import { AuthError, EditForbiddenError, InsufficientScopeError, TokenRejectedError } from "@/lib/auth";
import { describePermissions, requirePermission } from "@/lib/authz";
import { resolveCommentAccess } from "@/lib/comments/access";
import { describeCommentPermissions } from "@/lib/comments/permissions";
import { config, rateLimit } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { getSiteBySlug, getVersion } from "@/lib/db-sites";
import { activeActions, resolveAction } from "@/lib/data/actions";
import { DocumentEngineError } from "@/lib/data/engine";
import { admissionBatch, resolveRuntimeAdmission } from "@/lib/data/levels";
import { personalReview } from "@/lib/data/personal";
import { createDataPolicy } from "@/lib/data/policy";
import { discoverProfiles, identityScopes, ownProfile } from "@/lib/data/profiles";
import { getDataStore, type DataWriteResult } from "@/lib/data/store";
import { BadRequestError, QuotaExceededError } from "@/lib/errors";
import { isAppMember } from "@/lib/sharing/app-access";
import { isGuestUser } from "@/lib/guest";
import { managementReason } from "@/lib/management-reason";
import { publicationPolicy } from "@/lib/publication-policy";
import { isTokenSession, presentsToken } from "@/lib/publish-token";
import { memberRole, recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import type { Site } from "@/lib/types";
import { checkRateLimit, clientKey, RateLimitError, withRetryAfter } from "@/lib/ratelimit";
import { csrfSafe, isSameOrigin } from "@/lib/session";
import { canReadVersion, requestShareAccess } from "@/lib/share";
import { safeRelativePath } from "@/lib/storage/rules/paths";
import { editSite } from "@/lib/sites";
import { auditor } from "@/lib/token-powers";
import { authoredSource } from "@/lib/viewing/page";

type RouteContext = { params: Promise<{ slug: string }> };
type DataCode = "invalid_argument" | "conflict" | "quota_exceeded" | "resource_exhausted" |
  "not_granted" | "not_writer" | "capability_disabled" | "unavailable";

class DataHttpError extends Error {
  constructor(
    readonly statusCode: number, readonly code: DataCode | undefined, message: string, readonly refreshBinding?: true,
  ) { super(message); }
}

function notFound(): never {
  throw new DataHttpError(404, undefined, "site not found");
}

function invalid(message: string): never {
  throw new DataHttpError(400, "invalid_argument", message);
}

export function respondArtifactDataError(error: unknown, canRead?: (path: string) => boolean): Response {
  if (error instanceof DataHttpError) {
    if (error.statusCode === 404 && error.code === "capability_disabled") return dataDisabledResponse();
    return privateJson({ error: error.message, code: error.code, refresh_binding: error.refreshBinding }, error.statusCode);
  }
  if (error instanceof DocumentEngineError) {
    const status = { invalid_argument: 400, conflict: 409, quota_exceeded: 413 }[error.code];
    const current_version = error.documentPath && canRead?.(error.documentPath) ? error.currentVersion : undefined;
    return privateJson({ error: error.message, code: error.code, current_version }, status);
  }
  if (error instanceof PayloadTooLargeError) {
    return privateJson({ error: "Data request exceeds 1 MiB.", code: "quota_exceeded" }, 413);
  }
  if (error instanceof TokenRejectedError || error instanceof AuthError) return errorResponse(error);
  if (error instanceof RateLimitError) return withRetryAfter(privateJson({ error: error.message, code: "resource_exhausted" }, 429), error);
  console.error("[artifact data] request failed:", error);
  return privateJson({ error: "Artifact data is unavailable.", code: "unavailable" }, 503);
}

export function dataDisabledResponse() {
  const response = privateJson({ error: "site not found" }, 404);
  response.headers.set(dataRuntimeProtocol.dbDisabledHeader, "1");
  return response;
}

function dataHandler(handle: (request: Request, siteId: string) => Promise<Response>) {
  return async (request: Request, { params }: RouteContext): Promise<Response> => {
    try {
      const site = await getSiteBySlug((await params).slug);
      if (!site) notFound();
      return await handle(request, site.id);
    } catch (error) {
      return respondArtifactDataError(error);
    }
  };
}

type Batch = ReturnType<typeof admissionBatch>;

export async function runtimeAdmission(request: Request, siteId: string, servedVersionId?: string, batch?: Batch) {
  const versionId = servedVersionId ?? new URL(request.url).searchParams.get("version_id") ?? undefined;
  const admission = await resolveRuntimeAdmission(request, siteId, { versionId, readOnly: true, batch });
  if (!admission) return null;
  const current = await getVersion(admission.site.currentVersionId);
  const served = current?.id === admission.servedVersionId ? current : await getVersion(admission.servedVersionId);
  if (!current || !served || current.siteId !== siteId || served.siteId !== siteId) return null;
  return { ...admission, current, served };
}

type Admission = NonNullable<Awaited<ReturnType<typeof runtimeAdmission>>>;

export function hasData({ current, served, permissions }: Admission) {
  return Boolean(current.capabilities.db && served.capabilities.db && permissions.includes("site.data.read"));
}

export async function admittedDataActivity(request: Request, admission: Admission) {
  if (!hasData(admission)) return;
  const { access, site, current, served } = admission;
  const { canRead } = createDataPolicy({
    current: current.capabilities, served: served.capabilities,
    viewer: access,
  });
  const activity = await getDataStore().activity(site.id, canRead);
  if (await stillAdmitted(request, admission)) return activity;
}

async function stillAdmitted(request: Request, admission: Admission, batch?: Batch) {
  const { site, served, current, shareId, access } = admission;
  const fresh = await runtimeAdmission(request, site.id, served.id, batch);
  if (!fresh || !hasData(fresh) || fresh.current.id !== current.id || fresh.shareId !== shareId ||
      fresh.access.level !== access.level || fresh.access.viewerId !== access.viewerId) return;
  return true;
}

export function cardTimeReader(request: Request) {
  const batch = admissionBatch(request);
  return (siteId: string) => cardDataTime(request, siteId, undefined, batch);
}

export async function cardDataTime(request: Request, siteId: string, versionId?: string, batch?: Batch) {
  try {
    const admission = await runtimeAdmission(request, siteId, versionId, batch);
    if (!admission || admission.site.takenDownAt || !hasData(admission)) return;
    const { served, current, access } = admission;
    const { canRead } = createDataPolicy({ current: current.capabilities, served: served.capabilities,
      viewer: { level: access.level, viewerId: null } });
    const policy = JSON.stringify([current.id, served.id, current.capabilities.db, served.capabilities.db, access.level]);
    const time = await getDataStore().cardTime(siteId, policy, canRead, served.createdAt);
    if (time != null && time > served.createdAt && await stillAdmitted(request, admission, batch)) return time;
  } catch {
    // Freshness is optional metadata and must not take the card down with it.
  }
}

function isDataManager(level: DataLevel): level is "admin" | "owner" {
  return level === "admin" || level === "owner";
}

export async function readerDataLevel(request: Request, siteId: string, versionId: string) {
  const admission = await runtimeAdmission(request, siteId, versionId);
  if (admission?.session && hasData(admission) && isDataManager(admission.access.level)) return admission.access.level;
}

function hasArtifact({ current, served }: Admission) {
  return declaresArtifact(current.capabilities) && declaresArtifact(served.capabilities);
}

async function canOpenCommentComposer(request: Request, { site, current, served, shareId, session }: Admission) {
  if (!session || !declaresComments(current.capabilities) || !declaresComments(served.capabilities)) return false;
  const facts = await resolveCommentAccess(request, site, {
    siteId: site.id, versionId: served.id,
    entry: shareId ? { kind: "share", shareId } : { kind: "main" },
  }, session);
  return describeCommentPermissions(facts).canCreate;
}

async function admit(request: Request, siteId: string, servedVersionId?: string) {
  const admission = await runtimeAdmission(request, siteId, servedVersionId);
  if (!admission) notFound();
  if (!hasData(admission)) throw new DataHttpError(404, "capability_disabled", "site not found");
  return admission;
}

function writable({ session, access }: Admission) {
  return Boolean(session && access.viewerId && access.level !== "view");
}

function byToken({ session }: Admission) {
  return Boolean(session && isTokenSession(session));
}

function browserWritable(admission: Admission) {
  return writable(admission) && !byToken(admission);
}

/** For whom and where a page may write. It names the person, not the session: a page stays open when that is renewed. No secret. */
function pageWriteBinding({ access, site, servedVersionId, shareId }: Admission) {
  return createHash("sha256").update(JSON.stringify([access.viewerId, site.id, servedVersionId, shareId])).digest("hex");
}

function requirePageWrite(request: Request, admission: Admission) {
  if (!browserWritable(admission) || !isSameOrigin(request)) {
    throw new DataHttpError(403, "not_granted", "Data write is not allowed.");
  }
  if (request.headers.get(dataPageWriteHeader) !== pageWriteBinding(admission)) {
    throw new DataHttpError(403, "not_granted", "Data write is not allowed.", true);
  }
}

function accessPolicy(request: Request, admission: Admission, asLevel?: DataLevel, includeSelf = true) {
  const { access, current, served, shareId } = admission;
  const levels = dataRequestLevel.options;
  if (asLevel && levels.indexOf(asLevel) > levels.indexOf(access.level)) {
    invalid("as_level cannot exceed the caller's data access level.");
  }
  const level = asLevel ?? access.level;
  const policy = createDataPolicy({
    current: current.capabilities, served: served.capabilities, viewer: { level, viewerId: includeSelf ? access.viewerId : null },
  });
  const cursorScope = JSON.stringify([access.viewerId ?? clientKey(request), shareId, served.id, current.id, level]);
  return { ...policy, cursorScope, manager: isDataManager(level) };
}

async function auditManagement(request: Request, { site, management, session }: Admission, action: string) {
  const reason = managementReason(request);
  if (management && reason) await recordRbacAudit(rbacQuery, site.tenantId, auditor(session), action, site.id, reason);
}

function limitAnonymousRead(request: Request, admission: Admission) {
  if (!admission.session) checkRateLimit(request, Date.now(), `data:read:${clientKey(request)}`);
}

async function readInput<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  if (Number(request.headers.get("content-length")) > DATA_BATCH_MAX_BYTES) throw new PayloadTooLargeError();
  const body = await readBodyWithinUploadLimit(request, DATA_BATCH_MAX_BYTES);
  let raw: unknown;
  try { raw = await body.json(); }
  catch { invalid("Expected a JSON data request."); }
  const input = schema.safeParse(raw);
  if (!input.success) invalid("Invalid data request.");
  return input.data;
}

function logicalPath(input: unknown, parse: typeof parseCollectionPath): string {
  try { return parse(input).path; }
  catch (error) {
    if (error instanceof TypeError) invalid(error.message);
    throw error;
  }
}

function queryLevel(request: Request): DataLevel | undefined {
  const input = dataRequestLevel.optional().safeParse(new URL(request.url).searchParams.get("as_level") ?? undefined);
  if (!input.success) invalid("Invalid as_level.");
  return input.data;
}

export const describe = dataHandler(async (request, siteId) => {
  const admission = await admit(request, siteId);
  limitAnonymousRead(request, admission);
  const { canRead, manager } = accessPolicy(request, admission, queryLevel(request));
  await auditManagement(request, admission, "site.data.read");
  const moved = await recordCollections(siteId), records = await recordDocuments(admission.site, moved, manager, canRead);
  const stored = await getDataStore().describe(siteId, { canRead, includeTotalBytes: manager });
  const description: ArtifactDataDescription = {
    ...stored,
    collections: [...stored.collections.filter(({ path }) => !moved.has(path)),
      ...Array.from(moved, path => ({ path, count: records.filter(one => one.path.startsWith(path + "/")).length })).filter(({ count }) => count)],
    rules: {
      served: admission.served.capabilities.db?.rules ?? [],
      current: admission.current.capabilities.db?.rules ?? [],
    },
  };
  if (!await stillAdmitted(request, admission)) notFound();
  const response = privateJson(description);
  if (browserWritable(admission)) response.headers.set(dataPageWriteHeader, pageWriteBinding(admission));
  return response;
});

export const freshness = dataHandler(async (request, siteId) => {
  const admission = await admit(request, siteId);
  limitAnonymousRead(request, admission);
  const activity = await admittedDataActivity(request, admission);
  if (!activity) notFound();
  await auditManagement(request, admission, "site.data.read");
  return privateJson({ updatedAt: activity.updatedAt });
});

export const read = dataHandler(async (request, siteId) => {
  const admission = await runtimeAdmission(request, siteId);
  if (!admission) notFound();
  limitAnonymousRead(request, admission);
  const data = hasData(admission);
  const input = await readInput(request, dataReadRequest).catch(error => {
    if (!data) notFound();
    throw error;
  });
  if (input.action !== "profiles" && !data) return dataDisabledResponse();
  if (!admission.permissions.includes("site.data.read")) notFound();
  const context = accessPolicy(request, admission, input.as_level);
  await auditManagement(request, admission, "site.data.read");
  if (input.action === "profiles") {
    const result: ArtifactDataProfiles = { profiles: await scopedProfileRead(request, admission, { ids: input.ids ?? [] }) };
    return privateJson(result);
  }
  const response = await readDocuments(admission.site, input, context);
  if (!await stillAdmitted(request, admission)) notFound();
  return response;
});

async function readDocuments(site: Site, input: Exclude<z.infer<typeof dataReadRequest>, { action: "profiles" }>,
  context: ReturnType<typeof accessPolicy>) {
  const siteId = site.id;
  if (input.action === "get") {
    const key = logicalPath(input.path, parseDocumentPath), collection = key.slice(0, key.lastIndexOf("/"));
    const document = !context.canRead(key) ? null : (await recordCollections(siteId)).has(collection) ? await withRecords(site, collection, context.manager, engine => engine.get(key)) : await getDataStore().get(siteId, key);
    return privateJson({ document } satisfies ArtifactDataGet);
  }
  const { action, path, as_level: _asLevel, ...options } = input;
  const store = getDataStore();
  const page: ArtifactDataPage = (await recordCollections(siteId)).has(path)
    ? await withRecords(site, path, context.manager, engine => engine[action](path, options, context))
    : action === "list"
    ? await store.list(siteId, path, options, context)
    : await store.query(siteId, path, options, context);
  return privateJson(page);
}

async function scopedProfileRead(request: Request, admission: Admission, lookup: { ids: string[] } | { query: string }) {
  const scopes = await identityScopes(admission, admission.current.capabilities, admission.served.capabilities);
  if (!scopes?.profile) return null;
  const { session, site } = admission;
  if (session) checkRateLimit(request, Date.now(), `data:profiles:${site.id}:${admission.access.viewerId}`);
  const profiles = await discoverProfiles(request, admission, scopes, lookup);
  if (profiles === null) return null;
  const latest = await runtimeAdmission(request, site.id, admission.served.id);
  if (!latest || latest.session?.id !== session?.id || latest.shareId !== admission.shareId ||
      latest.current.id !== admission.current.id || !latest.session || latest.session.guest ||
      await isGuestUser(latest.session.userId) ||
      !await memberRole(site.tenantId, latest.session.userId)) return null;
  const latestScopes = await identityScopes(latest, latest.current.capabilities, latest.served.capabilities);
  return latestScopes?.profile && latestScopes.email === scopes.email ? profiles : null;
}

function pageConnector({ current, served }: Admission, name: string) {
  const active = current.capabilities.connectors;
  const visible = served.capabilities.connectors;
  if (!active || !visible ||
      !Object.hasOwn(active, name) || !Object.hasOwn(visible, name) ||
      !isDeepStrictEqual(active[name], visible[name])) return;
  return active[name];
}

function pageConnectors(admission: Admission) {
  return Object.keys(admission.served.capabilities.connectors ?? {}).filter(name => pageConnector(admission, name));
}

// A guest can opt in to personal app features only for an invitation they accepted.
async function personalAccess({ session, shareId, site }: Admission) {
  if (!session || shareId) return false;
  return (!session.guest && !await isGuestUser(session.userId)) || isAppMember(rbacQuery, site.id, session.userId);
}

function assertPageConnectorRun(admission: Admission | null, name: string, sessionId: string) {
  const declaration = admission && pageConnector(admission, name);
  if (!admission || admission.session?.id !== sessionId || !declaration ||
      dataRequestLevel.options.indexOf(admission.access.level) < dataRequestLevel.options.indexOf(declaration.run ?? "admin")) {
    throw new DataHttpError(403, "not_granted", "This viewer cannot run the connector from the page.");
  }
}

/** A token says who asks. Anybody else has to be the reader of this site, for an exact version. */
export const runtime = dataHandler(async (request, siteId) => {
  const admission = await runtimeAdmission(request, siteId);
  if (!admission || (!byToken(admission) && (!isSameOrigin(request) || !new URL(request.url).searchParams.get("version_id")))) notFound();
  limitAnonymousRead(request, admission);
  const input = await readInput(request, dataRuntimeRequest);
  const { site, session, role, current, served } = admission;
  switch (input.action) {
    case "permissions": {
      const result: RuntimePermissionMap = {
        user: "granted", permissions: "granted", ...(hasData(admission) && { db: "granted" }),
        ...(hasArtifact(admission) && { artifact: "granted", self: "granted" }),
        ...(current.capabilities.alerts === true && served.capabilities.alerts === true &&
          await personalAccess(admission) && { alerts: "granted" }),
        ...(declaresDownloads(current.capabilities) && declaresDownloads(served.capabilities) && { downloads: "granted" }),
        ...(pageConnectors(admission).length > 0 && { connectors: "granted" }),
        ...(await canOpenCommentComposer(request, admission) && { comments: "granted" }),
      };
      return privateJson(result);
    }
    case "connector_status": {
      const status = await readSiteConnectors(rbacQuery, site.id);
      const fresh = await runtimeAdmission(request, site.id, served.id);
      if (!status || !fresh || fresh.current.id !== current.id) notFound();
      const names = new Set(pageConnectors(fresh));
      return privateJson({ connectors: status.connectors.filter(connector => names.has(connector.name)).map(connectorStatus) });
    }
    case "connector_run": {
      if (!session || presentsToken(request)) {
        throw new DataHttpError(403, "not_granted", "A browser sign-in is required to run connectors from the page. With a token, use the connector's own run operation.");
      }
      assertPageConnectorRun(admission, input.name, session.id);
      const limited = await checkConnectorRunLimit(siteId, input.name);
      if (limited) return connectorRunResponse(limited);
      const result = await runConnector(site.slug, input.name, { authorize: async (q, locked) => {
        assertPageConnectorRun(await runtimeAdmission(request, locked.id, served.id), input.name, session.id);
        await assertSessionCurrent(q, session);
        return "page";
      } });
      return connectorRunResponse(result);
    }
    case "metadata":
      if (!hasArtifact(admission)) notFound();
      return privateJson({ title: admission.readerTitle });
    case "roles": {
      const result: RuntimeRoles = {
        isOwner: role === "owner",
        canEdit: Boolean(role !== "viewer" && (await describePermissions(request, site, session)).canEditContent),
      };
      return privateJson(result);
    }
    case "can": {
      if (!hasData(admission)) return privateJson(false);
      const parse = input.path.split("/").length % 2 ? parseCollectionPath : parseDocumentPath;
      const path = logicalPath(input.path, parse);
      const policy = accessPolicy(request, admission);
      return privateJson(input.operation === "read" ? policy.canRead(path)
        : writable(admission) && policy.canWrite(path));
    }
    case "me": {
      const scopes = await identityScopes(admission, current.capabilities, served.capabilities);
      return privateJson(scopes ? await ownProfile(admission, scopes) : null);
    }
    case "profiles": return privateJson(await scopedProfileRead(request, admission, { ids: input.ids }));
    case "search": return privateJson(await scopedProfileRead(request, admission, { query: input.query }));
  }
});

function notWriter(): never {
  throw new DataHttpError(403, "not_writer", "Content editing is unavailable in this view.");
}

export const runtimePublish = dataHandler(async (request, siteId) => {
  if (!isSameOrigin(request) || !new URL(request.url).searchParams.get("version_id")) notFound();
  const admission = await runtimeAdmission(request, siteId);
  if (!admission) notFound();
  if (!hasArtifact(admission)) throw new DataHttpError(403, "not_granted", "Self-publishing is not granted.");
  const { site, current, served, session, share } = admission;
  if (!allowsArtifactPublish(served.capabilities) || !allowsArtifactPublish(current.capabilities)) {
    throw new DataHttpError(403, "not_granted", "Self-publishing is disabled by the capability declaration.");
  }
  if (!session || isTokenSession(session) || (share && (share.mode !== "edit" || share.versionId))) notWriter();
  checkRateLimit(request);
  try {
    const { actor } = await requirePermission(request, site, "site.content.edit", session);
    if (current.id !== served.id) throw new DataHttpError(409, "conflict", "The served version is stale. Reload before publishing.");
    if (site.kind === "document" || current.packageMeta) notWriter();
    let raw: unknown;
    try {
      raw = await (await readBodyWithinUploadLimit(request)).json();
    } catch (error) {
      if (error instanceof SyntaxError) invalid("Expected JSON for self-publishing.");
      throw error;
    }
    const parsed = runtimePublishRequest.safeParse(raw);
    if (!parsed.success) invalid("Expected HTML or a list of file edits.");
    const sent = typeof parsed.data === "string" ? [{ path: served.entry, content: parsed.data }] : parsed.data;
    const files = sent.map(file => /\.html?$/i.test(file.path) ? { ...file, content: authoredSource(file.content) } : file);
    // The page may save its files. Naming the capabilities keeps it from giving itself others through reslope.json.
    const result = await editSite(site.slug, { files, capabilities: current.capabilities }, {
      ...apiAuditContext(request, actor),
      authorizeCommit: async (lockedSite, liveSession) => {
        if (liveSession?.id !== session.id || lockedSite.id !== site.id) notWriter();
        const readerSite = await publicationPolicy.readerSite(request, lockedSite);
        if (share) {
          const liveShare = await requestShareAccess(request, readerSite, liveSession);
          if (liveShare?.id !== share.id || liveShare.mode !== "edit" || liveShare.versionId) notWriter();
        }
        if (!await canReadVersion(request, readerSite, served.id, liveSession)) notWriter();
      },
    }, served.id);
    if (!result) notWriter();
    if ("conflict" in result) throw new DataHttpError(409, "conflict", "The version or file changed. Reload before publishing.");
    return privateJson({ versionId: result.version.id });
  } catch (error) {
    if (error instanceof TokenRejectedError) throw error;
    if (error instanceof AuthError || error instanceof EditForbiddenError || error instanceof InsufficientScopeError) notWriter();
    if (error instanceof BadRequestError) invalid(error.message);
    if (error instanceof PayloadTooLargeError || error instanceof QuotaExceededError) {
      throw new DataHttpError(error.statusCode, "quota_exceeded", error.message);
    }
    throw error;
  }
});

function assertWritable(writes: readonly { path: string }[], canWrite: (path: string) => boolean, forbidden: boolean) {
  for (const { path } of writes) {
    if (canWrite(logicalPath(path, parseDocumentPath))) continue;
    if (forbidden) throw new DataHttpError(403, "not_granted", "Data write is not allowed.");
    invalid("Data write is not allowed.");
  }
}

function actionsFor({ served, current }: Admission) {
  return activeActions(served.capabilities.db?.actions, current.capabilities.db?.actions);
}

export const listActions = dataHandler(async (request, siteId) => {
  const admission = await admit(request, siteId);
  if (!admission.access.viewerId) notFound();
  await auditManagement(request, admission, "site.data.read");
  return privateJson({ versionId: admission.served.id, actions: actionsFor(admission), dataTrust: "untrusted" });
});

export const runAction = dataHandler(async (request, siteId) => {
  const admission = await admit(request, siteId);
  const { viewerId } = admission.access;
  if (!viewerId) notFound();
  const input = await readInput(request, actionRunRequest);
  const actions = actionsFor(admission);
  if (!Object.hasOwn(actions, input.name)) notFound();
  const resolved = resolveAction(actions[input.name], viewerId, input);
  if (resolved.error !== undefined) invalid(resolved.error);
  try { safeRelativePath(resolved.path); }
  catch { invalid("Invalid action path."); }
  if (resolved.action === "set") {
    if (!/^[!-~]{1,256}$/.test(request.headers.get("idempotency-key") ?? "")) {
      invalid("A create action requires an Idempotency-Key of 1–256 printable ASCII characters without spaces.");
    }
    return writeDocuments(request, admission, { name: input.name, operation: resolved });
  }
  await auditManagement(request, admission, "site.data.read");
  const response = await readDocuments(admission.site, resolved, accessPolicy(request, admission));
  if (!await stillAdmitted(request, admission)) notFound();
  return response;
});

/** The person's own browser controls or token. No page operation can supply an approval, a viewer or a summary. */
export const personal = dataHandler(async (request, siteId) => {
  const admission = await admit(request, siteId);
  const { session, access: { viewerId }, current, served } = admission;
  if (!session || !viewerId || request.headers.has(dataPageWriteHeader) || (!byToken(admission) && !isSameOrigin(request)) ||
      !await personalAccess(admission)) {
    throw new DataHttpError(403, "not_granted", "Open the app directly with your signed-in account.");
  }
  const input = await readInput(request, personalDataRequest);
  const canChange = writable(admission);
  const mutate = input.action !== "review" && input.action !== "export";
  if (mutate && !canChange) throw new DataHttpError(403, "not_granted", "Data write is not allowed.");
  if ("path" in input) {
    try { safeRelativePath(input.path); }
    catch { invalid("Invalid personal record path."); }
    logicalPath(input.path, parseDocumentPath);
  }
  checkRateLimit(request, Date.now(), `data:personal:${viewerId}`);
  const store = getDataStore();
  const { sources, generation } = await store.personalData(siteId, viewerId);
  const authorizeCommit = async () => {
    const live = await admit(request, siteId);
    if (live.session?.id !== session.id || live.access.viewerId !== viewerId || live.shareId ||
        live.access.level !== admission.access.level || live.current.id !== current.id || live.served.id !== served.id) notFound();
  };
  await authorizeCommit();
  if (input.action === "export") return privateJson({ documents: sources.map(row => row.document) });
  const { canRead, canShare } = accessPolicy(request, admission);
  const state = personalReview(sources, {
    viewerId, siteId, versionId: current.id, generation, writable: canChange, canRead, canShare,
    sharing: current.id === served.id ? current.capabilities.db?.sharing : undefined,
  });
  if (!("review" in input)) return privateJson(state);
  const stale = () => new DataHttpError(409, "conflict", "The record or sharing options changed. Review them again.");
  const commit = { updatedBy: viewerId, ifGeneration: generation, authorizeCommit };
  if (input.action === "delete_all") {
    if (input.review !== state.review || !state.records.length) throw stale();
    await store.changePersonal(siteId, { ...commit, change: { action: "delete", paths: state.records.map(row => row.path) } });
  } else {
    const record = state.records.find(row => row.path === input.path);
    if (!record || input.review !== record.review) throw stale();
    if (input.action === "share") {
      if (!record.preview || record.shared) throw stale();
      await store.changePersonal(siteId, { ...commit, change: { action: "share", source: record.path, ...record.preview } });
    } else if (input.action === "withdraw") {
      if (!record.shared) throw stale();
      await store.changePersonal(siteId, { ...commit, change: { action: "withdraw", path: record.shared.path } });
    } else {
      await store.changePersonal(siteId, { ...commit, change: { action: "delete", paths: [record.path] } });
    }
  }
  return privateJson({ ok: true });
});

export const write = dataHandler(async (request, siteId) => writeDocuments(request, await admit(request, siteId)));

type NamedCreate = { name: string; operation: Extract<ReturnType<typeof resolveAction>, { action: "set" }> };

async function writeDocuments(request: Request, admission: Admission, named?: NamedCreate) {
  const { session, site: { id: siteId } } = admission;
  const { viewerId } = admission.access;
  const page = !named && request.headers.has(dataPageWriteHeader);
  const key = request.headers.get("idempotency-key");
  if (page) {
    requirePageWrite(request, admission);
    if (!new URL(request.url).searchParams.get("version_id") || !key) {
      invalid("A page write requires a served version and idempotency key.");
    }
  }
  if (named && admission.access.level === "view") throw new DataHttpError(403, "not_granted", "Data write is not allowed.");
  if (!session || !viewerId || admission.access.level === "view") invalid("Data write is not allowed.");
  if (!csrfSafe(request)) throw new DataHttpError(403, "not_granted", "Cross-site request rejected");
  const now = Date.now();
  checkRateLimit(request, now, `data:write:caller:${viewerId}`);
  checkRateLimit(request, now, `data:write:site:${siteId}`, rateLimit.burst * 4, rateLimit.perMin * 4);
  const { as_level, ...operation } = named ? { ...named.operation, as_level: undefined } : page
    ? { ...await readInput(request, dataPageWriteRequest), as_level: undefined }
    : await readInput(request, dataWriteRequest);
  const input = operation.action === "acquire"
    ? { acquire: operation, requireVersion: isTokenSession(session) }
    : { writes: operation.action === "batch" ? operation.writes : [operation], requireVersion: !page || operation.action === "batch" };
  const writes = input.writes ?? [input.acquire];
  assertWritable(writes, accessPolicy(request, admission, as_level).canWrite, page || !!named);
  await auditManagement(request, admission, "site.data.write");

  async function authorize() {
    const current = await admit(request, siteId);
    if (current.access.viewerId !== viewerId || current.shareId !== admission.shareId) notFound();
    if (named && (current.served.id !== admission.served.id || current.current.id !== admission.current.id)) notFound();
    if (page) requirePageWrite(request, current);
    const policy = accessPolicy(request, current, as_level);
    assertWritable(writes, policy.canWrite, page || !!named);
    return policy;
  }

  // Keep page-chosen keys separate from agent receipts, preserving existing host-generated retries.
  const callerId = named ? `action:${named.name}:${viewerId}` : page && key?.startsWith("page:") ? `page:${viewerId}` : viewerId;
  let result: DataWriteResult;
  try {
    const records = await writesRecords(admission.site, writes.map(({ path }) => path));
    if (records && !isDataManager(as_level ?? admission.access.level)) throw new DocumentEngineError("invalid_argument", "Only editors can write to a content collection.");
    result = records ? await writeRecords(siteId, input, session, async () => { await authorize(); }) : await getDataStore().write(siteId, {
      ...input, updatedBy: viewerId,
      idempotency: key === null ? undefined : { key, callerId },
      authorizeCommit: async () => { await authorize(); },
    });
  } catch (error) {
    const { canRead } = await authorize();
    return respondArtifactDataError(error, canRead);
  }
  const { canRead } = await authorize();
  const response: ArtifactDataWrite = {
    ...result,
    writes: result.writes.map(write => canRead(write.path) ? write : { path: write.path }),
  };
  return privateJson(response);
}

export async function prepareArtifactDataExport(
  request: Request,
  siteId: string,
  { versionId, format = "sqlite", collection, includeSelf = true }: {
    versionId?: string; format?: string; collection?: string; includeSelf?: boolean;
  } = {},
) {
  const admission = await admit(request, siteId, versionId);
  const asLevel = queryLevel(request);
  const { canRead, manager, cursorScope } = accessPolicy(request, admission, asLevel, includeSelf);
  if (!manager || !admission.session) throw new DataHttpError(403, "not_granted", "Data manager access required.");
  if (format !== "json" && (format !== "sqlite" || collection !== undefined)) invalid("Invalid data export format.");
  const key = format === "json" ? logicalPath(collection, parseCollectionPath) : undefined;
  const moved = await recordCollections(siteId), records = await recordDocuments(admission.site, key === undefined ? moved : moved.has(key) ? [key] : [], true, canRead);
  const bytes = key === undefined
    ? await getDataStore().exportSqlite(siteId, path => !moved.has(path.slice(0, path.lastIndexOf("/"))) && canRead(path), records)
    : Buffer.from(JSON.stringify((moved.has(key) ? { collection: key, generation: 0, documents: records } : await getDataStore().exportCollection(siteId, key, canRead)) satisfies ArtifactDataCollection));

  const refreshed = accessPolicy(request, await admit(request, siteId, versionId), asLevel, includeSelf);
  if (!refreshed.manager) throw new DataHttpError(403, "not_granted", "Data manager access required.");
  if (refreshed.cursorScope !== cursorScope) {
    throw new DataHttpError(503, "unavailable", "Data access changed during export. Retry the request.");
  }
  const by = auditor(admission.session);
  const reason = managementReason(request) ?? "Data export";
  return {
    bytes, filename: `${admission.site.slug}-data.${format}`,
    contentType: format === "sqlite" ? "application/vnd.sqlite3" : "application/json",
    audit: (q: RbacQuery) => recordRbacAudit(q, admission.site.tenantId, by, "site.data.export", siteId, reason),
  };
}

export const exportData = dataHandler(async (request, siteId) => {
  const params = new URL(request.url).searchParams;
  const { bytes, filename, contentType, audit } = await prepareArtifactDataExport(request, siteId, {
    format: params.get("format") ?? undefined,
    collection: params.get("collection") ?? undefined,
  });
  const response = new Response(bytes, { headers: {
    "cache-control": "private, no-store",
    "content-type": contentType,
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "x-content-type-options": "nosniff",
  } });
  await audit(rbacQuery);
  return response;
});

async function dataManager(request: Request, siteId: string, versionId?: string) {
  const admission = await admit(request, siteId, versionId);
  const { session, access: { viewerId } } = admission;
  const asLevel = queryLevel(request);
  if (!session || !viewerId || !isDataManager(admission.access.level) ||
      (asLevel && (!isDataManager(asLevel) || (asLevel === "owner" && admission.access.level !== "owner")))) {
    throw new DataHttpError(403, "not_granted", "Data manager access required.");
  }
  const policy = accessPolicy(request, admission, asLevel);
  return { ...admission, session, viewerId, canWrite: policy.canWrite };
}

function assertSameManager(initial: Awaited<ReturnType<typeof dataManager>>, live: Awaited<ReturnType<typeof dataManager>>) {
  if (live.session.id !== initial.session.id || live.viewerId !== initial.viewerId || live.shareId !== initial.shareId) notFound();
}

export const snapshots = dataHandler(async (request, siteId) => {
  const manager = await dataManager(request, siteId);
  const result: ArtifactDataSnapshots = await getDataStore().snapshots(siteId);
  assertSameManager(manager, await dataManager(request, siteId, manager.served.id));
  return privateJson(result);
});

export const restore = dataHandler(async (request, siteId) => {
  const manager = await dataManager(request, siteId);
  if (!csrfSafe(request)) throw new DataHttpError(403, "not_granted", "Cross-site request rejected");
  const now = Date.now();
  checkRateLimit(request, now, `data:write:caller:${manager.viewerId}`);
  checkRateLimit(request, now, `data:write:site:${siteId}`, rateLimit.burst * 4, rateLimit.perMin * 4);
  const { generation, if_generation } = await readInput(request, dataRestoreRequest);
  const result: ArtifactDataRestore = await getDataStore().restore(siteId, {
    generation, ifGeneration: if_generation, updatedBy: manager.viewerId, canWrite: manager.canWrite,
    authorizeCommit: async (q, paths, nextGeneration) => {
      if (manager.shareId && config.dbDriver === "postgres") {
        await q("SELECT id FROM site_shares WHERE id=$1 FOR SHARE", [manager.shareId]);
      }
      const live = await dataManager(request, siteId, manager.served.id);
      assertSameManager(manager, live);
      if (paths.some(path => !live.canWrite(path))) invalid("Data restore is not allowed by the write rules.");
      const generations = `Restored data generation ${generation} as ${nextGeneration}`;
      const reason = managementReason(request);
      await recordRbacAudit(q, live.site.tenantId, auditor(live.session), "site.data.restore", siteId,
        reason ? `${generations}. ${reason}` : generations);
    },
  });
  return privateJson(result);
});
