import { assertPresentedBearerAlive } from "@/lib/auth";
import { requirePermission } from "@/lib/authz";
import { getSiteBySlug, listVersions } from "@/lib/db-sites";
import { fail, type DiscussionViewer } from "@/lib/discussions/model";
import { sessionReceiptShare } from "@/lib/notifications/receipts";
import { publicationPolicy } from "@/lib/publication-policy";
import { nameColumn } from "@/lib/rbac-access";
import { resolveSession } from "@/lib/session";
import { readableVersionFilter, shareTokenFromRequest } from "@/lib/share";
import type { Session, Site } from "@/lib/types";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { auditCommentAccess, resolveCommentAccess } from "./access";

const auditedRequests = new WeakSet<Request>();

export async function commentSite(slug: string): Promise<Site> {
  const site = await getSiteBySlug(slug);
  if (!site || site.deletedAt) return fail(404, "Site not found");
  return site;
}

export async function facts(request: Request, site: Site, scope: CommentScope, session: Session | null) {
  await assertPresentedBearerAlive(request, session);
  if (scope.siteId !== site.id) return fail(404, "Discussion not found");
  const value = await resolveCommentAccess(request, site, scope, session);
  if (value.canReadArtifact && !auditedRequests.has(request)) {
    await auditCommentAccess(request, site, value);
    auditedRequests.add(request);
  }
  return value;
}

function memo<T>(load: (key: string) => Promise<T>) {
  const loaded = new Map<string, Promise<T>>();
  return (key = "") => {
    if (!loaded.has(key)) loaded.set(key, load(key));
    return loaded.get(key)!;
  };
}

/** Answers access questions for one operation. Build a new one to check access again. */
export function discussionViewer(request: Request, site: Site, session: Session | null): DiscussionViewer {
  const readable = memo(() => readableVersionFilter(request, site, session));
  const access = memo(scope => facts(request, site, JSON.parse(scope), session));
  return {
    userId: session?.userId ?? null,
    site,
    access: ({ siteId, versionId, entry }) => access(JSON.stringify({
      siteId, versionId, entry: entry.kind === "share" ? { kind: entry.kind, shareId: entry.shareId } : { kind: entry.kind },
    })),
    canEdit: memo(() => requirePermission(request, site, "site.content.edit", session, false).then(() => true, () => false)),
    isEditor: memo(() => requirePermission(request, site, "site.content.edit", session, false).then(({ viewerEdit }) => !viewerEdit, () => false)),
    nameColumn: memo(() => nameColumn(session, site)),
    // The same answer as canReadVersion, with the artifact-wide part resolved once.
    canReadVersion: memo(async id => await publicationPolicy.allowsRequestVersion(request, site, id) && (
      (await readable())(id) || (!shareTokenFromRequest(request) && Boolean(await sessionReceiptShare(site, id, session))))),
    versions: memo(async () => new Map((await listVersions(site.id)).map((version, index, all) => [
      version.id, { number: all.length - index, createdAt: version.createdAt, entry: version.entry, packagePaths: Boolean(version.packageMeta) },
    ]))),
  };
}

export async function viewerFor(request: Request, slug: string) {
  return discussionViewer(request, await commentSite(slug), await resolveSession(request));
}
