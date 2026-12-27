import { captureEvent } from "@/lib/product-analytics";
import type { z } from "zod";
import type {
  AssociateCommentInput,
  commentAggregateQuerySchema,
  CommentScope,
  CreateCommentInput,
  ReplyCommentInput,
  EditCommentInput,
  DeleteCommentInput,
  ResolveCommentInput,
  CommentSettings,
  CommentEmoji,
} from "@reslope/contracts/discussions/contracts";
import { listThreads, overviewThreads, readMessages, readResultOptions, readThread } from "@/lib/discussions/threads";
import { unreadMessages, type ReadProgress, type UnreadArguments } from "@/lib/discussions/unread";
import {
  assertCanCreate, createThread, deleteMessage, editMessage, linkResult, react, reply, setResolution,
} from "@/lib/discussions/writes";
import { canonicalCommentEmoji } from "./emoji";
import { rbacQuery, rbacTransaction } from "@/lib/db";
import { getVersion } from "@/lib/db-sites";
import { assertSessionCurrent } from "@/lib/authorized-commit";
import { resolveSession, csrfSafe } from "@/lib/session";
import { readableVersionFilter } from "@/lib/share";
import { checkRateLimit, clientKey } from "@/lib/ratelimit";
import { prepareCommentEvidence } from "./evidence";
import { detachMainLink } from "@/lib/main-link";
import type { Session, Site } from "@/lib/types";
import type { RbacQuery } from "@/lib/rbac-store";
import { describeCommentPermissions } from "./permissions";
import { auditor } from "@/lib/token-powers";
import { fail } from "./store";
import { storedCommentSettings } from "./access";
import type { DiscussionViewer, Query } from "@/lib/discussions/model";
import { readAccess } from "@/lib/discussions/visibility";
import { commentSite, discussionViewer, facts, viewerFor } from "./viewer";
import { preflightWrite, write } from "./writer";
export { commentSite };

export async function getCommentPermissions(request: Request, slug: string, scope: CommentScope) {
  const site = await commentSite(slug);
  return getCommentPermissionsForSite(request, site, scope);
}

export async function getCommentPermissionsForSite(request: Request, site: Site, scope: CommentScope) {
  const session = await resolveSession(request);
  const access = await facts(request, site, scope, session);
  if (!access.canReadArtifact) return fail(404, "Artifact not found");
  const { userId, mainPolicy, shareMode } = access;
  const readable = await readableVersionFilter(request, site, session);
  const acceptsLogin = scope.entry.kind === "main"
    ? access.canReadMainArtifact && mainPolicy !== "off"
    : shareMode === "comment" || shareMode === "edit";
  return {
    ...describeCommentPermissions(access), // Only the right to the whole history accepts a version that nobody was given.
    canReadVersions: readable(""),
    isAuthenticated: Boolean(userId), userId, needsLogin: !userId && acceptsLogin,
  };
}

function read<Args extends unknown[], Result>(operation: (q: Query, viewer: DiscussionViewer, ...args: Args) => Promise<Result>) {
  return async (request: Request, slug: string, ...args: Args) => operation(rbacQuery, await viewerFor(request, slug), ...args);
}
export const getCommentDetail = read(readThread);
export const getMessages = read(readMessages);
export const listComments = read(listThreads);
export const overviewComments = read(overviewThreads);
export const commentResultOptions = read(async (q, viewer, id: string) => ({ versions: await readResultOptions(q, viewer, id) }));

export async function listAggregate(
  request: Request,
  slug: string,
  { shareId, entry, ...query }: z.infer<typeof commentAggregateQuerySchema>,
) {
  const viewer = await viewerFor(request, slug);
  return listThreads(rbacQuery, viewer, {
    ...query, kind: "aggregate", siteId: viewer.site.id,
    entry: shareId ? { kind: "share", shareId } : entry ? { kind: "main" } : undefined,
  });
}

export async function createComment(request: Request, slug: string, input: CreateCommentInput) {
  const session = await preflightWrite(request);
  const site = await commentSite(slug);
  const access = await readAccess(discussionViewer(request, site, session), input.scope);
  // Reading the artifact is slow, so it happens before the transaction and not at all for a repeat.
  const [repeat] = await rbacQuery(
    "SELECT id FROM comment_messages WHERE author_user_id=$1 AND client_request_id=$2", [session.userId, input.clientRequestId]);
  if (!repeat) assertCanCreate(access);
  const version = await getVersion(input.scope.versionId);
  if (!version || version.siteId !== site.id) return fail(400, "Comment file not found");
  const evidence = repeat ? null : await prepareCommentEvidence(site, version, input.anchor, input.uniqueQuote);
  const { id, replayed } = await write(request, slug, (q, writer) => createThread(q, writer, input, evidence), thread => thread.id);
  if (!replayed) captureComment("comment_created", request, session, site, id, input);
  return { detail: await getCommentDetail(request, slug, id), replayed };
}
export async function replyComment(request: Request, slug: string, id: string, input: ReplyCommentInput) {
  const { message, replayed, site, session } = await write(request, slug,
    async (q, writer, site, session) => ({ ...await reply(q, writer, id, input), site, session }), result => result.message.id);
  if (!replayed) captureComment("comment_replied", request, session, site, id, input);
  return message;
}
function captureComment(event: string, request: Request, { userId }: Session, site: Site, threadId: string,
  { scope, attachmentIds, mentions }: ReplyCommentInput & { scope?: CommentScope }) {
  const properties = {
    thread_id: threadId, ...(scope && { version_id: scope.versionId }),
    attachment_count: attachmentIds?.length ?? 0, mention_count: mentions?.length ?? 0,
  };
  captureEvent(event, { request, userId, site, properties });
}
export async function mutateMessage(
  request: Request, slug: string, id: string, messageId: string, input: EditCommentInput | DeleteCommentInput, action: "edit" | "delete",
) {
  return write(request, slug, (q, writer) => action === "edit"
    ? editMessage(q, writer, id, messageId, input as EditCommentInput)
    : deleteMessage(q, writer, id, messageId, input), () => messageId);
}
export async function resolveComment(request: Request, slug: string, id: string, input: ResolveCommentInput) {
  return write(request, slug, (q, writer) => setResolution(q, writer, id, input), () => id);
}
export async function associateCommentResult(request: Request, slug: string, id: string, input: AssociateCommentInput) {
  return write(request, slug, (q, writer) => linkResult(q, writer, id, input), () => id);
}
export async function setCommentReaction(request: Request, slug: string, threadId: string, messageId: string, emoji: CommentEmoji, reacted: boolean) {
  const canonical = canonicalCommentEmoji(emoji);
  if (!canonical) return fail(400, "Expected one Unicode emoji");
  return write(request, slug, (q, writer) => react(q, writer, threadId, messageId, canonical, reacted), () => messageId);
}
export async function commentSettings(request: Request, slug: string, input?: CommentSettings) {
  async function settings(q: RbacQuery, site: Site, session: Session | null) {
    const scope: CommentScope = { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" } };
    const permissions = describeCommentPermissions(await facts(request, site, scope, session));
    if (!(input ? permissions.canManageSettings : permissions.canAggregate)) return fail(404, "Settings not found");
    if (input) {
      const { mainPolicy } = input;
      await detachMainLink(q, site, { comments: mainPolicy !== "off" }, auditor(session));
      await q(`INSERT INTO site_comment_settings(site_id,main_policy,updated_by,updated_at) VALUES($1,$2,$3,$4)
        ON CONFLICT(site_id) DO UPDATE SET main_policy=excluded.main_policy,
        updated_by=excluded.updated_by,updated_at=excluded.updated_at`, [site.id, mainPolicy, session!.userId, Date.now()]);
    }
    const { mainPolicy, readerAccess } = await storedCommentSettings(q, site.id);
    return { mainPolicy: mainPolicy ?? "login", readerAccess };
  }
  if (!input) return settings(rbacQuery, await commentSite(slug), await resolveSession(request));
  return write(request, slug, (q, _writer, site, session) => settings(q, site, session), (_result, site) => site.id);
}

export async function commentUnread(request: Request, slug: string, input: UnreadArguments & ReadProgress & { readerId?: string }) {
  const session = await resolveSession(request);
  const writing = request.method !== "GET";
  // Progress polling has its own allowance so it cannot starve replies or sign-in.
  const reader = session?.userId ?? clientKey(request);
  checkRateLimit(request, Date.now(), `comment-progress:${writing ? "write" : "read"}:${reader}`, 60, 120);
  if (writing) {
    if (!csrfSafe(request)) fail(401, "Cross-site request rejected");
    if (!session) return fail(401, "Sign in to save reading progress");
    // Another tab may have signed in to a different account since the reader saw this.
    if (input.readerId !== session.userId) fail(409, "Someone else has signed in since this was read");
  }
  const run = async (q: RbacQuery) => {
    await assertSessionCurrent(q, session);
    const viewer = discussionViewer(request, await commentSite(slug), session);
    return unreadMessages(q, viewer, input, writing ? input : undefined);
  };
  return writing ? rbacTransaction(run) : run(rbacQuery);
}
