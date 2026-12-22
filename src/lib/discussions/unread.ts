import { commentReadScopeKey, type CommentScope } from "@reslope/contracts/discussions/contracts";
import { fail, parameters, type DiscussionViewer, type Query } from "./model";
import { visibleSpaces } from "./visibility";

export interface UnreadArguments {
  versionId: string;
  shareId?: string;
  aggregate?: boolean;
  history?: boolean;
  /** Baseline kept by a reader without an account. */
  since?: number;
}
export interface ReadProgress { through?: number; messageIds?: string[] }

const LIMIT = 1000;
const SCOPE = "user_id=$1 AND site_id=$2 AND scope_key=$3";
const MESSAGES = "comment_messages m JOIN comment_threads t ON t.id=m.thread_id JOIN comment_spaces s ON s.id=t.space_id";

export function unreadMessage(alias: string, actor: string, baseline: string) {
  return `${alias}.deleted_at IS NULL AND (${alias}.author_user_id<>${actor} OR ${actor} IS NULL) AND ${alias}.created_at>${baseline} AND NOT EXISTS (SELECT 1 FROM comment_read_messages receipt WHERE receipt.user_id=${actor} AND receipt.message_id=${alias}.id)`;
}

/** When this account last caught up in a scope, or null before its first visit. */
export async function readThrough(q: Query, viewer: DiscussionViewer, scopeKey: string): Promise<number | null> {
  const [progress] = await q(`SELECT read_through FROM comment_read_scopes WHERE ${SCOPE}`, [viewer.userId, viewer.site.id, scopeKey]);
  return progress ? Number(progress.read_through) : null;
}

/** Lists unread messages. With `progress`, first records what the account has read. */
export async function unreadMessages(q: Query, viewer: DiscussionViewer, input: UnreadArguments, progress?: ReadProgress) {
  const { versionId, shareId, aggregate, history } = input;
  const scope: CommentScope = {
    siteId: viewer.site.id, versionId, entry: shareId ? { kind: "share", shareId } : { kind: "main" },
  };
  const now = Date.now();
  const { params, bind, list } = parameters();
  const { where: spaces } = await visibleSpaces(q, viewer, bind, scope, aggregate ? "aggregate" : history ? "history" : "version");
  if (aggregate && shareId) fail(404, "Discussion not found");
  if (history && (aggregate || shareId)) fail(400, "History is only available for the main discussion");

  const account = [viewer.userId, viewer.site.id, commentReadScopeKey(versionId, shareId, aggregate, history)];
  let since = Math.min(input.since ?? now, now), initialized = true;
  if (viewer.userId) {
    if (progress) {
      const through = Math.min(progress.through ?? now, now);
      await q("INSERT INTO comment_read_scopes(user_id,site_id,scope_key,read_through) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", [...account, through]);
      if (progress.through !== undefined) await q(`UPDATE comment_read_scopes SET read_through=$4 WHERE ${SCOPE} AND read_through<$4`, [...account, through]);
    }
    const saved = await readThrough(q, viewer, account[2]!);
    initialized = saved !== null;
    since = saved ?? now;
  }
  const actor = bind(viewer.userId);
  const where = `${spaces} AND ${unreadMessage("m", actor, bind(since))}`;
  if (progress?.messageIds?.length) {
    const receipt = parameters(...params);
    await q(`INSERT INTO comment_read_messages(user_id,message_id) SELECT ${actor},m.id FROM ${MESSAGES} WHERE ${where} AND m.id IN (${receipt.list(progress.messageIds)}) ON CONFLICT DO NOTHING`, receipt.params);
  }
  const messages = await q(`SELECT m.id,m.thread_id,m.created_at FROM ${MESSAGES} WHERE ${where} ORDER BY m.created_at,m.id LIMIT ${LIMIT + 1}`, params);
  if (progress) {
    // Everything before the oldest unread message is read, so its receipts can go.
    since = Math.max(since, messages.length ? Number(messages[0].created_at) - 1 : now);
    await q(`UPDATE comment_read_scopes SET read_through=$4 WHERE ${SCOPE}`, [...account, since]);
    await q(`DELETE FROM comment_read_messages WHERE user_id=$1 AND message_id IN (SELECT m.id FROM ${MESSAGES} WHERE s.site_id=$2 AND m.created_at <= (SELECT MIN(read_through) FROM comment_read_scopes WHERE user_id=$1 AND site_id=$2))`, account.slice(0, 2));
  }
  return {
    since, initialized, snapshotAt: now, hasMore: messages.length > LIMIT,
    messages: messages.slice(0, LIMIT).map(m => ({ id: String(m.id), threadId: String(m.thread_id), createdAt: Number(m.created_at) })),
  };
}
