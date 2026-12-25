import { assertPresentedBearerAlive } from "@/lib/auth";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { rbacTransaction } from "@/lib/db";
import { createId, toSite } from "@/lib/metadata-model";
import { claimImages } from "@/lib/discussions/images";
import { syncMentions } from "@/lib/discussions/mentions";
import { fail } from "@/lib/discussions/model";
import type { DiscussionWriter } from "@/lib/discussions/writes";
import { CommentImageError } from "@/lib/errors";
import { autoFollow, recordReply } from "@/lib/notifications/events";
import { rememberShareAccess } from "@/lib/notifications/receipts";
import { isTokenSession } from "@/lib/publish-token";
import { checkRateLimit } from "@/lib/ratelimit";
import { recordRbacAudit } from "@/lib/rbac-access";
import type { RbacQuery } from "@/lib/rbac-store";
import { csrfSafe, resolveSession } from "@/lib/session";
import { auditor } from "@/lib/token-powers";
import type { Session, Site } from "@/lib/types";
import { mentionAudience } from "./mentions";
import { ensureSpace, fingerprint, legacyCommentFingerprint } from "./store";
import { discussionViewer } from "./viewer";

const preflightSessions = new WeakMap<Request, Session>();
export async function preflightWrite(request: Request): Promise<Session> {
  const existing = preflightSessions.get(request);
  if (existing) return existing;
  if (!csrfSafe(request)) fail(401, "Cross-site request rejected");
  checkRateLimit(request);
  const session = await resolveSession(request);
  await assertPresentedBearerAlive(request, session);
  if (!session) return fail(401, "Sign in to comment");
  preflightSessions.set(request, session);
  return session;
}

/** Runs one audited change. The session, site and access are all checked again inside the transaction. */
export async function write<T>(
  request: Request, slug: string,
  work: (q: RbacQuery, writer: DiscussionWriter, site: Site, session: Session) => Promise<T>,
  target: (result: T, site: Site) => string,
): Promise<T> {
  const session = await preflightWrite(request);
  return rbacTransaction(async q => {
    await assertSessionCurrent(q, session);
    const [row] = await q("SELECT * FROM sites WHERE slug=$1 AND deleted_at IS NULL", [slug]);
    if (!row) return fail(404, "Site not found");
    const site = toSite(row), writer = discussionWriter(q, request, site, session);
    const result = await work(q, writer, site, session);
    await writer.audit("comment.mutation", target(result, site), `${request.method} ${new URL(request.url).pathname}`);
    return result;
  });
}

function discussionWriter(q: RbacQuery, request: Request, site: Site, session: Session): DiscussionWriter {
  const { userId } = session, agent = isTokenSession(session);
  return {
    ...discussionViewer(request, site, session),
    userId,
    actorKind: agent ? "agent" : "user",
    newId: createId,
    spaceFor: scope => ensureSpace(q, scope),
    fingerprint: value => fingerprint(q, value),
    matchesFingerprint: async (stored, value) =>
      stored === await fingerprint(q, value) || stored === await legacyCommentFingerprint(q, { ...value }),
    bindImages: async (scope, messageId, ids) => {
      if (!await claimImages(q, scope, userId, messageId, ids, Date.now()))
        throw new CommentImageError(409, "image_unavailable", "An image is unavailable in this discussion; upload it again");
    },
    syncMentions: (scope, messageId, body, mentions, now) =>
      syncMentions(q, mentionAudience(site, scope, session), messageId, body, mentions, agent ? "agent" : "user", now),
    follow: (threadId, source, now) => autoFollow(q, threadId, userId, source, now),
    announceReply: (threadId, messageId, now) => recordReply(q, threadId, messageId, userId, agent, now),
    rememberAccess: scope => rememberShareAccess(q, request, site, scope, session),
    audit: (action, targetId, reason) => recordRbacAudit(q, site.tenantId, auditor(session), action, targetId, reason),
  };
}
