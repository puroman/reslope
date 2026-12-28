import { canActOnComment, describeCommentPermissions, type CommentAccessFacts, type CommentTargetAction } from "@/lib/comments/permissions";
import type {
  AssociateCommentInput, CommentContext, CommentMessage, CommentReaction, CommentScope, CreateCommentInput,
  DeleteCommentInput, EditCommentInput, ReplyCommentInput, ResolveCommentInput,
} from "@reslope/contracts/discussions/contracts";
import type { CommentMention } from "@reslope/contracts/discussions/mention-types";
import { EMPTY_CONTEXT } from "./evidence";
import { attachCommentImages, loadReactions } from "./messages";
import { cut, fail, messageDTO, selectThreads, type DiscussionViewer, type Query, type Row } from "./model";
import { canAssociateResult, visibleThread } from "./threads";
import { openThread, readAccess } from "./visibility";

/** The signed-in author of one transaction. Every effect joins that transaction. */
export interface DiscussionWriter extends DiscussionViewer {
  userId: string;
  actorKind: "user" | "agent";
  newId(prefix: string): string;
  spaceFor(scope: CommentScope): Promise<string>;
  fingerprint(request: object): Promise<string>;
  matchesFingerprint(stored: unknown, request: object): Promise<boolean>;
  bindImages(scope: CommentScope, messageId: string, attachmentIds: string[]): Promise<void>;
  syncMentions(scope: CommentScope, messageId: string, body: string, mentions: CommentMention[], now: number): Promise<void>;
  follow(threadId: string, source: "create" | "reply", now: number): Promise<void>;
  announceReply(threadId: string, messageId: string, now: number): Promise<void>;
  rememberAccess(scope: CommentScope): Promise<void>;
  audit(action: string, targetId: string, reason: string): Promise<void>;
}

const REACTIONS_PER_AUTHOR = 12, REACTIONS_PER_MESSAGE = 64;

export function assertCanCreate(access: CommentAccessFacts) {
  if (!describeCommentPermissions(access).canCreate) fail(403, "Comment creation is not allowed");
}

/**
 * Starts a thread. `evidence` is null when the caller found an earlier copy of this request. Such a copy is answered
 * to its author as long as they may read it, even where they may not write any more: they never heard that it was saved.
 */
export async function createThread(q: Query, writer: DiscussionWriter, input: CreateCommentInput, evidence: CommentContext | null) {
  const access = await readAccess(writer, input.scope);
  const request = { type: "create", ...input };
  const earlier = await findRepeat(q, writer, input.clientRequestId, request);
  if (earlier) return { id: String(earlier.thread_id), replayed: true };
  assertCanCreate(access);
  if (!evidence) return fail(409, "Replayed comment is no longer available");
  const id = writer.newId("cth"), now = Date.now();
  await q("INSERT INTO comment_threads(id,space_id,created_by,anchor,context_snapshot,created_at,updated_at) VALUES($1,$2,$3,$4::text::jsonb,$5::text::jsonb,$6,$6)",
    [id, await writer.spaceFor(input.scope), writer.userId, storable(input.anchor), storable(evidence), now]);
  await addMessage(q, writer, { threadId: id, scope: input.scope, root: true, input, request, now });
  return { id, replayed: false };
}

export async function reply(q: Query, writer: DiscussionWriter, threadId: string, input: ReplyCommentInput) {
  const { found, access } = await openThread(q, writer, threadId);
  const request = { type: "reply", threadId, ...input };
  const earlier = await findRepeat(q, writer, input.clientRequestId, request);
  if (earlier) return { message: await withImages(q, earlier), replayed: true };
  if (!describeCommentPermissions(access).canReply) fail(403, "Replies are not allowed");
  const now = Date.now();
  const row = await addMessage(q, writer, { threadId, scope: found.space, root: false, input, request, now });
  await touch(q, threadId, now);
  return { message: await withImages(q, row), replayed: false };
}

export async function editMessage(q: Query, writer: DiscussionWriter, threadId: string, messageId: string, input: EditCommentInput) {
  const { found } = await openMessage(q, writer, threadId, messageId, "edit", input.expectedRevision);
  const { body, attachmentIds, mentions = [] } = input;
  if (!body.trim()) {
    const images = attachmentIds ?? await q("SELECT id FROM comment_attachments WHERE message_id=$1 AND deleted_at IS NULL AND ready=1 LIMIT 1", [messageId]);
    if (!images.length) fail(400, "Comment needs text or an image");
  }
  const now = Date.now();
  await writer.syncMentions(found.space, messageId, body, mentions, now);
  const [row] = await q("UPDATE comment_messages SET body=$1,rich_content=$2::text::jsonb,edited_at=$3,revision=revision+1 WHERE id=$4 AND revision=$5 RETURNING *",
    [plainBody(body), richContent(input), now, messageId, input.expectedRevision]);
  if (!row) fail(409, "Comment changed; refresh before trying again");
  if (attachmentIds) await writer.bindImages(found.space, messageId, attachmentIds);
  await touch(q, threadId, now);
  return withImages(q, row);
}

/** Leaves a tombstone. Deleting the first message also clears what the thread quoted from the artifact. */
export async function deleteMessage(q: Query, writer: DiscussionWriter, threadId: string, messageId: string, input: DeleteCommentInput) {
  const { found, message } = await openMessage(q, writer, threadId, messageId, "delete", input.expectedRevision);
  const now = Date.now();
  await writer.syncMentions(found.space, messageId, "", [], now);
  const [row] = await q("UPDATE comment_messages SET body=NULL,rich_content=NULL,deleted_at=$1,deleted_by=$2,revision=revision+1 WHERE id=$3 AND revision=$4 RETURNING *",
    [now, writer.userId, messageId, input.expectedRevision]);
  if (!row) fail(409, "Comment changed; refresh before trying again");
  for (const table of ["comment_context_assets", "comment_attachments"]) {
    await q(`UPDATE ${table} SET deleted_at=$1 WHERE message_id=$2 AND deleted_at IS NULL`, [now, messageId]);
  }
  if (message.isRoot) {
    const anchor = { kind: "document", schemaVersion: 1, filePath: found.thread.anchor.filePath };
    await q("UPDATE comment_threads SET anchor=$1::text::jsonb,context_snapshot=$2::text::jsonb WHERE id=$3", [JSON.stringify(anchor), JSON.stringify(EMPTY_CONTEXT), threadId]);
  }
  await touch(q, threadId, now);
  return withImages(q, row);
}

export async function setResolution(q: Query, writer: DiscussionWriter, threadId: string, input: ResolveCommentInput) {
  const { found, access } = await openThread(q, writer, threadId);
  const resolved = input.status === "resolved";
  const target = { scope: found.space, threadCreatorId: found.thread.createdBy };
  if (!canActOnComment(access, resolved ? "resolve" : "reopen", target)) fail(403, "Action is not allowed");
  const now = Date.now();
  return updateThread(q, writer, threadId, input.expectedRevision, now,
    { status: input.status, resolved_by: resolved ? writer.userId : null, resolved_at: resolved ? now : null });
}

/** Records which version answered the feedback, or clears it. */
export async function linkResult(q: Query, writer: DiscussionWriter, threadId: string, input: AssociateCommentInput) {
  const { found, access } = await openThread(q, writer, threadId);
  if (!await canAssociateResult(writer, access)) fail(403, "Action is not allowed");
  const { versionId } = input, { actorKind } = writer;
  if (versionId && !((await writer.versions()).has(versionId) && await writer.canReadVersion(versionId))) fail(404, "Version not found");
  const now = Date.now();
  const thread = await updateThread(q, writer, threadId, input.expectedRevision, now, versionId
    ? { result_version_id: versionId, result_associated_by: writer.userId, result_associated_at: now, result_actor_kind: actorKind }
    : { result_version_id: null, result_associated_by: null, result_associated_at: null, result_actor_kind: null });
  await writer.audit("comment.result.associate", threadId,
    JSON.stringify({ previousVersionId: found.thread.resultVersionId ?? null, versionId, actorKind }));
  return thread;
}

/** Sets or clears one emoji. Repeating the call changes nothing. */
export async function react(
  q: Query, writer: DiscussionWriter, threadId: string, messageId: string, emoji: string, reacted: boolean,
): Promise<CommentReaction[]> {
  const { access } = await openThread(q, writer, threadId);
  if (!describeCommentPermissions(access).canReply) fail(403, "Comment reactions are not allowed");
  const [message] = await q("SELECT id FROM comment_messages WHERE id=$1 AND thread_id=$2 AND deleted_at IS NULL", [messageId, threadId]);
  if (!message) fail(404, "Comment not found");
  const load = async () => (await loadReactions(q, [messageId], writer.userId)).get(messageId) ?? [];
  if (!reacted) {
    await q("DELETE FROM comment_reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3", [messageId, writer.userId, emoji]);
    return load();
  }
  const current = await load(), same = current.find(reaction => reaction.emoji === emoji);
  if (same?.reacted) return current;
  if (current.filter(reaction => reaction.reacted).length >= REACTIONS_PER_AUTHOR) fail(409, "You can add up to 12 different reactions per message");
  if (!same && current.length >= REACTIONS_PER_MESSAGE) fail(409, "This message has reached its limit of 64 different reactions");
  await q("INSERT INTO comment_reactions(message_id,user_id,emoji,created_at) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", [messageId, writer.userId, emoji, Date.now()]);
  return load();
}

/** An earlier copy of the same request. Reusing its ID for something else is a conflict. */
async function findRepeat(q: Query, writer: DiscussionWriter, clientRequestId: string, request: object): Promise<Row | undefined> {
  const [earlier] = await q("SELECT * FROM comment_messages WHERE author_user_id=$1 AND client_request_id=$2", [writer.userId, clientRequestId]);
  if (earlier && !await writer.matchesFingerprint(earlier.request_fingerprint, request)) fail(409, "Request ID was already used for different content");
  return earlier;
}

async function addMessage(q: Query, writer: DiscussionWriter, { threadId, scope, root, input, request, now }: {
  threadId: string; scope: CommentScope; root: boolean; input: ReplyCommentInput; request: object; now: number;
}) {
  const id = writer.newId("cmsg");
  const [row] = await q("INSERT INTO comment_messages(id,thread_id,author_user_id,is_root,body,rich_content,client_request_id,request_fingerprint,created_at) VALUES($1,$2,$3,$4,$5,$6::text::jsonb,$7,$8,$9) RETURNING *",
    [id, threadId, writer.userId, root ? 1 : 0, plainBody(input.body), richContent(input), input.clientRequestId, await writer.fingerprint(request), now]);
  await writer.bindImages(scope, id, input.attachmentIds ?? []);
  await writer.follow(threadId, root ? "create" : "reply", now);
  await writer.rememberAccess(scope);
  // A mention reuses the reply's notification, so the reply has to be announced first.
  if (!root) await writer.announceReply(threadId, id, now);
  await writer.syncMentions(scope, id, input.body, input.mentions ?? [], now);
  return row;
}

async function openMessage(
  q: Query, writer: DiscussionWriter, threadId: string, messageId: string, action: CommentTargetAction, expectedRevision: number,
) {
  const { found, access } = await openThread(q, writer, threadId);
  const [row] = await q("SELECT * FROM comment_messages WHERE id=$1 AND thread_id=$2", [messageId, threadId]);
  if (!row) return fail(404, "Message not found");
  const message = messageDTO(row);
  const allowed = canActOnComment(access, action, {
    scope: found.space, threadCreatorId: found.thread.createdBy,
    messageAuthorId: message.authorUserId, messageDeleted: message.content.state === "deleted",
  });
  if (!allowed) fail(403, "Action is not allowed");
  if (message.revision !== expectedRevision) fail(409, "Comment changed; refresh before trying again");
  return { found, message };
}

async function updateThread(
  q: Query, writer: DiscussionWriter, id: string, expectedRevision: number, now: number, values: Record<string, string | number | null>,
) {
  const columns = Object.keys(values).map((column, index) => `${column}=$${index + 4}`).join(",");
  const updated = await q(`UPDATE comment_threads SET ${columns},revision=revision+1,updated_at=$1 WHERE id=$2 AND revision=$3 RETURNING id`,
    [now, id, expectedRevision, ...Object.values(values)]);
  if (!updated.length) fail(409, "Thread changed; refresh before trying again");
  const [{ thread }] = await selectThreads(q, "WHERE t.id=$1", [id], await writer.nameColumn());
  return visibleThread(thread, writer);
}

const touch = (q: Query, threadId: string, now: number) => q("UPDATE comment_threads SET updated_at=$1 WHERE id=$2", [now, threadId]);
// Write these as $n::text::jsonb: for a bare jsonb parameter Bun would encode the string a second time.
const storable = (value: object) => JSON.stringify(value, (_key, part) => typeof part === "string" ? cut(part) : part);
const plainBody = (body: string) => body || "[Image attachment]";
const richContent = ({ body, bodyFormat = "plain", mentions = [] }: Pick<ReplyCommentInput, "body" | "bodyFormat" | "mentions">) =>
  JSON.stringify({ body, format: bodyFormat, mentions });

async function withImages(q: Query, row: Row): Promise<CommentMessage> {
  const message = messageDTO(row);
  await attachCommentImages([message], q);
  return message;
}
