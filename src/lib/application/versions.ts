import { ensureAnonId } from "@/lib/anon";
import { errorResponse, json, parseExpectedVersion, parseUploadInput, versionConflictResponse } from "@/lib/api-http";
import { auditRequestMeta, type AuditContext } from "@/lib/audit";
import { describePermissions, requirePermission, requireVisiblePermission } from "@/lib/authz";
import { rbacQuery } from "@/lib/db";
import { withPublishOperation } from "@/lib/publish-operation";
import { checkRateLimit } from "@/lib/ratelimit";
import { nameColumn } from "@/lib/rbac-access";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { readableVersionFilter, readAccess, shareTokenFromRequest } from "@/lib/share";
import { getSiteView, listVersions, replaceDocument, replaceSiteContent, siteUrl } from "@/lib/sites";
import type { Session, Site } from "@/lib/types";
import { versionCapabilities } from "@/lib/version-capabilities";
import { publicationDataGuidance } from "./publication-data-hints";

type Context = { params: Promise<{ slug: string }> };
const notFound = () => json({ error: "site not found" }, 404);

/** Who published each version, for signed-in readers. */
async function authorsOf(site: Site, viewer: Session) {
  const rows = await rbacQuery(
    `SELECT a.version_id,a.actor_user_id,${await nameColumn(viewer, site)} AS name,u.avatar_url FROM audit_log a JOIN users u ON u.id=a.actor_user_id
     WHERE a.site_id=$1 AND a.action IN ('create','edit','rollback','fork')`, [site.id]);
  const text = (value: unknown) => value == null ? null : String(value);
  return new Map(rows.map(row => [text(row.version_id), {
    name: text(row.name), avatar: text(row.avatar_url), own: row.actor_user_id === viewer.userId,
  }]));
}

export async function GET(request: Request, context: Context): Promise<Response> {
  try {
    const { slug } = await context.params;
    const site = (await getSiteView(slug))?.site;
    const access = site && await readAccess(request, site);
    const all = access && await listVersions(slug);
    if (!all) return notFound();
    const mayRead = await readableVersionFilter(request, site);
    const versions = all.filter(version => mayRead(version.id));
    const { canManageSharing: canManageOfficial } = await describePermissions(request, site);
    // A share link shows the versions without the people behind them.
    const activity = new URL(request.url).searchParams.has("activity") && access !== "share" && !shareTokenFromRequest(request);
    const viewer = activity ? await resolveSession(request) : null;
    const authors = viewer && await authorsOf(site, viewer);
    const response = json({
      officialRevision: canManageOfficial ? site.officialRevision : undefined, canManageOfficial,
      versions: authors ? versions.map(version => ({ ...version, actor: authors.get(version.id) })) : versions,
      currentVersionId: versions.find(version => version.current)?.id ?? null,
    });
    if (activity) response.headers.set("cache-control", "private, no-store");
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}

async function publishVersion(request: Request, slug: string): Promise<Response> {
  checkRateLimit(request);
  const site = (await getSiteView(slug))?.site;
  if (!site) return notFound();
  const { anonId, cookie } = ensureAnonId(request);
  const { actor } = await requireVisiblePermission(request, site, "site.content.edit");
  await assertMutationOrigin(request, site);

  const input = await parseUploadInput(request);
  if (input.draft !== undefined) return json({ error: "Set Draft through the lifecycle endpoint when updating an artifact" }, 400);
  if (input.official) await requirePermission(request, site, "site.version.official.manage", undefined, false);
  const { value: expected, rejection } = parseExpectedVersion(request);
  if (rejection) return rejection;
  const audit: AuditContext = {
    authorizationRequest: request, actor: { ...actor, anonId: actor.anonId ?? anonId }, method: "api", ...auditRequestMeta(request),
  };
  const replace = site.kind === "document" ? replaceDocument : replaceSiteContent;
  const result = await replace(slug, input, audit, expected);
  if (!result) return notFound();
  if ("conflict" in result) return versionConflictResponse(result.currentVersionId);

  const { site: saved, version } = result;
  const response = json(await publicationDataGuidance({
    slug: saved.slug, url: siteUrl(saved.slug), title: saved.title, kind: saved.kind, versionId: version.id,
    ...versionCapabilities(version.capabilities),
    officialVersionId: saved.officialVersionId, officialRevision: saved.officialRevision,
  }, result));
  if (cookie) response.headers.append("set-cookie", cookie);
  return response;
}

/** Replaces all files with the upload. With `expected_version` a version published in between is a conflict. */
export async function POST(request: Request, context: Context): Promise<Response> {
  return withPublishOperation(request, async received => {
    try {
      return await publishVersion(received, (await context.params).slug);
    } catch (error) {
      return errorResponse(error);
    }
  });
}
