import { requireCommentAccess } from "@/lib/comments/access";
import { mentionAudience } from "@/lib/comments/mentions";
import { fail } from "@/lib/comments/store";
import { commentSite, discussionViewer } from "@/lib/comments/viewer";
import { rbacQuery } from "@/lib/db";
import { listShares } from "@/lib/db-shares";
import { listVersions } from "@/lib/db-sites";
import { mentionCandidates } from "@/lib/discussions/mentions";
import { aggregateSources } from "@/lib/discussions/visibility";
import { resolveSession } from "@/lib/session";
import { readableVersionFilter } from "@/lib/share";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";

export function scopeFor(siteId: string, { versionId, shareId }: { versionId: string; shareId?: string }): CommentScope {
  return { siteId, versionId, entry: shareId ? { kind: "share", shareId } : { kind: "main" } };
}

export async function suggestedPeople(request: Request, slug: string, query: { versionId: string; shareId?: string; q: string }) {
  const session = await resolveSession(request) ?? fail(401, "Authentication required");
  const site = await commentSite(slug);
  const scope = scopeFor(site.id, query);
  await requireCommentAccess(request, site, scope, session);
  return mentionCandidates(rbacQuery, mentionAudience(site, scope, session.userId), query.q);
}

export async function filterChoices(request: Request, { slug }: { slug: string }) {
  const site = await commentSite(slug), session = await resolveSession(request);
  const sources = await aggregateSources(rbacQuery, discussionViewer(request, site, session));
  const [history, links] = await Promise.all([listVersions(site.id), listShares(site.id)]);
  const readable = await readableVersionFilter(request, site, session);
  const published = new Set([site.currentVersionId, site.officialVersionId].filter((id): id is string => !!id));
  return {
    versions: history.flatMap(({ id, entry, packageMeta, createdAt }, index) => readable(id)
      ? [{ id, entry, packagePaths: Boolean(packageMeta), createdAt, number: history.length - index }] : []),
    shares: links.filter(link => sources.includesShare(link.id)).map(link => {
      const { id, label, source, createdAt, mode, versionId, revokedAt, expiresAt } = link;
      return {
        id, label: label || null, source, createdAt, mode,
        versionIds: (versionId ? [versionId] : [...published]).filter(readable),
        active: !site.takenDownAt && revokedAt === null && (expiresAt === null || expiresAt > Date.now()),
      };
    }),
    authors: sources.authors,
  };
}
