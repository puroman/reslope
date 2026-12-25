import type { CommentMessage, CommentPage, CommentReaction } from "@reslope/contracts/discussions/contracts";
import { attachmentDTO, cursorDecode, cursorEncode, messageDTO, parameters, type DiscussionViewer, type Query, type Row } from "./model";

/** The next page of every requested thread, in one query however many threads there are. */
export async function messagePages(
  q: Query, threadIds: string[], viewer: DiscussionViewer, limit = 30, cursor?: string,
): Promise<Map<string, CommentPage<CommentMessage>>> {
  if (!threadIds.length) return new Map();
  const after = cursorDecode(cursor, { threadId: threadIds[0] });
  const { params, bind, list } = parameters();
  let where = `m.thread_id IN (${list(threadIds)})`;
  if (after) {
    const time = bind(after.time);
    where += ` AND (m.created_at>${time} OR (m.created_at=${time} AND m.id>${bind(after.id)}))`;
  }
  const rows = await q(`SELECT * FROM (SELECT m.*,${await viewer.nameColumn()} AS author_display_name,u.avatar_url AS author_avatar_url,ROW_NUMBER() OVER (PARTITION BY m.thread_id ORDER BY m.created_at,m.id) AS place
    FROM comment_messages m LEFT JOIN users u ON u.id=m.author_user_id WHERE ${where}) page WHERE place<=${bind(limit + 1)} ORDER BY thread_id,place`, params);
  const byThread = groupBy(rows, "thread_id");
  const pages = new Map(threadIds.map(threadId => {
    const found = byThread.get(threadId) ?? [];
    const items = found.slice(0, limit).map(messageDTO), last = items.at(-1);
    const nextCursor = found.length > limit && last ? cursorEncode({ threadId }, last.createdAt, last.id) : null;
    return [threadId, { items, nextCursor }];
  }));
  const messages = [...pages.values()].flatMap(page => page.items);
  await attachCommentImages(messages, q);
  await attachReactions(messages, q, viewer.userId);
  return pages;
}

export async function attachCommentImages(messages: CommentMessage[], q: Query) {
  if (!messages.length) return;
  const { params, list } = parameters();
  const images = groupBy(await q(`SELECT * FROM comment_attachments WHERE message_id IN (${list(messages.map(m => m.id))}) AND deleted_at IS NULL AND ready=1 ORDER BY created_at,id`, params), "message_id");
  for (const message of messages) {
    message.attachments = message.content.state === "deleted" ? [] : (images.get(message.id) ?? []).map(attachmentDTO);
  }
}

async function attachReactions(messages: CommentMessage[], q: Query, userId: string | null) {
  const reactions = await loadReactions(q, messages.filter(m => m.content.state !== "deleted").map(m => m.id), userId);
  for (const message of messages) message.reactions = reactions.get(message.id) ?? [];
}

export async function loadReactions(q: Query, messageIds: string[], userId: string | null): Promise<Map<string, CommentReaction[]>> {
  if (!messageIds.length) return new Map();
  const { params, list } = parameters(userId);
  const rows = await q(`SELECT message_id,emoji,COUNT(*) AS count,MAX(CASE WHEN user_id=$1 THEN 1 ELSE 0 END) AS reacted FROM comment_reactions
    WHERE message_id IN (${list(messageIds)}) GROUP BY message_id,emoji ORDER BY MIN(created_at),emoji`, params);
  return new Map([...groupBy(rows, "message_id")].map(([id, group]) => [id, group.map(r => ({
    emoji: String(r.emoji), count: Number(r.count), reacted: Number(r.reacted) === 1,
  }))]));
}

function groupBy(rows: Row[], column: string) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = String(row[column]), group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
