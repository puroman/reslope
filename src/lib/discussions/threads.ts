import { canActOnComment, describeCommentPermissions, type CommentAccessFacts } from "@/lib/comments/permissions";
import {
  commentReadScopeKey, type CommentListFilter, type CommentMessage, type CommentOverview, type CommentScope, type CommentThread, type CommentThreadDetail,
} from "@reslope/contracts/discussions/contracts";
import { messagePages } from "./messages";
import {
  commentSearchBodySql, cursorDecode, cursorEncode, cut, fail, messageDTO, parameters, selectThreads,
  type DiscussionViewer, type Query, type StoredThread,
} from "./model";
import { readThrough, unreadMessage } from "./unread";
import { openThread, visibleSpaces } from "./visibility";

export async function readThread(q: Query, viewer: DiscussionViewer, id: string): Promise<CommentThreadDetail> {
  const { found } = await openThread(q, viewer, id);
  return (await describeThreads(q, viewer, [found]))[0];
}

export async function readMessages(q: Query, viewer: DiscussionViewer, id: string, cursor?: string, limit?: number) {
  const { found, access } = await openThread(q, viewer, id);
  const page = (await messagePages(q, [id], viewer, limit, cursor)).get(id)!;
  return { ...page, permissions: messagePermissions(access, found, page.items) };
}

export async function listThreads(q: Query, viewer: DiscussionViewer, filter: CommentListFilter) {
  const aggregate = filter.kind === "aggregate";
  const history = !aggregate && Boolean(filter.history);
  const { site, userId } = viewer;
  if (history && filter.scope.entry.kind !== "main") fail(400, "History is only available for the main discussion");
  if (aggregate && filter.siteId !== site.id) fail(404, "Discussion not found");
  const scope: CommentScope = aggregate
    ? { siteId: site.id, versionId: site.currentVersionId, entry: { kind: "main" } } : filter.scope;
  const { params, bind } = parameters();
  const { access, where: spaces } = await visibleSpaces(q, viewer, bind, scope, aggregate ? "aggregate" : history ? "history" : "version");

  // The SQL and the cursor use the same normalized filters. Existing cursors depend on field order.
  const { kind, status = null, q: search = null, participated, unread, mentioned, answered, cursor, limit = 30 } = filter;
  const key = {
    kind, siteId: site.id, versionId: aggregate ? filter.versionId ?? null : history ? null : scope.versionId,
    entry: aggregate ? filter.entry ?? null : scope.entry, status, q: search,
    participated: participated ? userId : null, ...(unread && { unread: true }),
    ...(mentioned && { mentioned: userId }), ...(answered && { answered: true }),
    authorUserId: aggregate ? filter.authorUserId ?? null : null,
    sort: aggregate ? filter.sort ?? "activity" : "activity",
  };
  const { versionId, entry, authorUserId, sort } = key;
  const conditions = [spaces];
  if (aggregate && versionId) conditions.push(`s.version_id=${bind(versionId)}`);
  if (aggregate && entry) conditions.push(entry.kind === "main" ? "s.kind='main'" : `s.share_id=${bind(entry.shareId)}`);
  if (unread) {
    if (!userId) return fail(401, "Sign in to filter unread comments");
    const readScope = commentReadScopeKey(scope.versionId, scope.entry.kind === "share" ? scope.entry.shareId : undefined, aggregate, history);
    const since = await readThrough(q, viewer, readScope) ?? Date.now();
    conditions.push(hasMessage(unreadMessage("m", bind(userId), bind(since))));
  }
  if (search) conditions.push(hasMessage(matches(bind(searchPattern(search)))));
  if (participated) {
    if (!userId) return fail(401, "Sign in to filter participated comments");
    conditions.push(hasMessage(`m.author_user_id=${bind(userId)}`));
  }
  if (mentioned) {
    if (!userId) return fail(401, "Sign in to filter comments that mention you");
    conditions.push(hasMessage(`m.deleted_at IS NULL AND EXISTS (SELECT 1 FROM comment_mentions cm
      WHERE cm.message_id=m.id AND cm.removed_at IS NULL AND cm.mentioned_user_id=${bind(userId)})`));
  }
  if (answered) conditions.push("t.result_version_id IS NOT NULL");
  if (authorUserId) conditions.push(`t.created_by=${bind(authorUserId)}`);

  const after = cursorDecode(cursor, key);
  const found = cursor || unread ? null
    : await q(`SELECT t.status,COUNT(*) AS total FROM comment_threads t JOIN comment_spaces s ON s.id=t.space_id WHERE ${conditions.join(" AND ")} GROUP BY t.status`, params);
  const countOf = (wanted: string) => Number(found?.find(row => row.status === wanted)?.total ?? 0);
  const counts = found && { open: countOf("open"), resolved: countOf("resolved") };
  if (status) conditions.push(`t.status=${bind(status)}`);
  const time = sort === "activity" ? "updated_at" : "created_at";
  const [direction, beyond] = sort === "oldest" ? ["ASC", ">"] : ["DESC", "<"];
  if (after) {
    const last = bind(after.time);
    conditions.push(`(t.${time}${beyond}${last} OR (t.${time}=${last} AND t.id${beyond}${bind(after.id)}))`);
  }
  const rows = await selectThreads(q, `WHERE ${conditions.join(" AND ")} ORDER BY t.${time} ${direction},t.id ${direction} LIMIT ${bind(limit + 1)}`, params, await viewer.nameColumn());
  const page = rows.slice(0, limit), last = page.at(-1)?.thread;
  const items = await describeThreads(q, viewer, page);
  if (search) await attachSearchMatches(q, items, search);
  return {
    items,
    ...(counts && { total: status ? counts[status] : counts.open + counts.resolved, counts }),
    nextCursor: rows.length > limit && last
      ? cursorEncode(key, sort === "activity" ? last.updatedAt : last.createdAt, last.id) : null,
    permissions: { ...describeCommentPermissions(access), isAuthenticated: Boolean(userId) },
  };
}

const OVERVIEW = 300, EXCERPT = 280;
/** Where all open threads are and who began them. The list has their whole text, a page at a time. */
export async function overviewThreads(
  q: Query, viewer: DiscussionViewer, scope: CommentScope, reach: "version" | "history" | "aggregate",
): Promise<CommentOverview> {
  const { params, bind, list } = parameters();
  const { where } = await visibleSpaces(q, viewer, bind, scope, reach);
  const totals = await q(`SELECT t.status,COUNT(*) AS total FROM comment_threads t JOIN comment_spaces s ON s.id=t.space_id WHERE ${where} GROUP BY t.status`, params);
  const countOf = (wanted: string) => Number(totals.find(row => row.status === wanted)?.total ?? 0);
  const counts = { open: countOf("open"), resolved: countOf("resolved") };
  const name = await viewer.nameColumn();
  const threads = await selectThreads(q, `WHERE ${where} AND t.status='open' ORDER BY t.updated_at DESC,t.id DESC LIMIT ${OVERVIEW}`, params, name);
  if (!threads.length) return { items: [], counts };

  const ids = parameters(), among = ids.list(threads.map(({ thread }) => thread.id));
  const sizes = await q(`SELECT thread_id,COUNT(*) AS total FROM comment_messages WHERE thread_id IN (${among}) GROUP BY thread_id`, ids.params);
  const roots = await q(`SELECT m.*,${name} AS author_display_name,u.avatar_url AS author_avatar_url
    FROM comment_messages m LEFT JOIN users u ON u.id=m.author_user_id WHERE m.is_root=1 AND m.thread_id IN (${among})`, ids.params);
  const sizeOf = new Map(sizes.map(row => [String(row.thread_id), Number(row.total)]));
  const rootOf = new Map(roots.map(row => [String(row.thread_id), messageDTO(row)]));
  const rights = new Map<string, { canRead: boolean; canAssociateResult: boolean }>(), versions = await viewer.versions();
  const items: CommentOverview["items"] = [];
  for (const { thread, space } of threads) {
    const root = rootOf.get(thread.id);
    if (!root) continue;
    if (!rights.has(space.id)) {
      // Access can end between the queries and here, for example when a link is revoked.
      const access = await viewer.access(space);
      rights.set(space.id, { canRead: describeCommentPermissions(access).canRead, canAssociateResult: await canAssociateResult(viewer, access) });
    }
    const { canRead, canAssociateResult: canLink } = rights.get(space.id)!;
    if (!canRead) continue;
    const { authorUserId, authorDisplayName, authorAvatarUrl, createdAt, content } = root, version = versions.get(space.versionId);
    items.push({
      id: thread.id, versionId: space.versionId, ...(version && { versionNumber: version.number }), anchor: thread.anchor,
      root: { authorUserId, authorDisplayName, authorAvatarUrl, createdAt,
        content: content.state === "visible" ? { state: "visible", body: cut(content.body, EXCERPT), ...(content.format && { format: content.format }) } : content },
      replies: (sizeOf.get(thread.id) ?? 1) - 1,
      answered: Boolean((await visibleThread(thread, viewer)).resultVersionId), canAssociateResult: canLink,
    });
  }
  return { items, counts };
}

/** Hides the associated result from a viewer who cannot read that version. */
export async function visibleThread(thread: CommentThread, viewer: DiscussionViewer): Promise<CommentThread> {
  const { resultVersionId } = thread;
  if (!resultVersionId || !await viewer.canReadVersion(resultVersionId)) return { ...thread, resultVersionId: null, resultAssociation: null };
  return { ...thread, resultVersionNumber: (await viewer.versions()).get(resultVersionId)?.number ?? null };
}

export async function canAssociateResult(viewer: DiscussionViewer, access: CommentAccessFacts) {
  return Boolean(access.userId && access.canWriteArtifactDiscussion) && await viewer.isEditor();
}

/** The versions this viewer may link as the result, newest first. */
export async function readResultOptions(q: Query, viewer: DiscussionViewer, id: string) {
  const { access } = await openThread(q, viewer, id);
  if (!await canAssociateResult(viewer, access)) fail(403, "Action is not allowed");
  const options = [];
  for (const [id, { createdAt, number }] of await viewer.versions()) {
    if (await viewer.canReadVersion(id)) options.push({ id, createdAt, number });
  }
  return options;
}

/** Completes threads the caller already selected through the visibility rule. */
async function describeThreads(q: Query, viewer: DiscussionViewer, threads: StoredThread[]): Promise<CommentThreadDetail[]> {
  const pages = await messagePages(q, threads.map(({ thread }) => thread.id), viewer);
  const details: CommentThreadDetail[] = [];
  for (const found of threads) {
    const { space } = found, access = await viewer.access(space);
    // Access can end between the page query and here, for example when a link is revoked.
    const { canRead, canReply } = describeCommentPermissions(access);
    if (!canRead) continue;
    const thread = await visibleThread(found.thread, viewer), messages = pages.get(thread.id)!;
    const original = (await viewer.versions()).get(space.versionId);
    const canPreview = access.canReadArtifact && await viewer.canReadVersion(space.versionId);
    const target = { scope: space, threadCreatorId: thread.createdBy };
    details.push({
      thread, space,
      ...(original && { originalVersion: {
        number: original.number,
        preview: canPreview ? { entry: original.entry, packagePaths: original.packagePaths } : null,
      } }),
      messages,
      permissions: {
        canReply,
        canAssociateResult: await canAssociateResult(viewer, access),
        canResolve: canActOnComment(access, "resolve", target),
        canReopen: canActOnComment(access, "reopen", target),
        messages: messagePermissions(access, found, messages.items),
      },
    });
  }
  return details;
}

function messagePermissions(access: CommentAccessFacts, { space, thread }: StoredThread, messages: CommentMessage[]) {
  return Object.fromEntries(messages.map(message => {
    const target = {
      scope: space, threadCreatorId: thread.createdBy,
      messageAuthorId: message.authorUserId, messageDeleted: message.content.state === "deleted",
    };
    return [message.id, { canEdit: canActOnComment(access, "edit", target), canDelete: canActOnComment(access, "delete", target) }];
  }));
}

const hasMessage = (condition: string) => `EXISTS (SELECT 1 FROM comment_messages m WHERE m.thread_id=t.id AND ${condition})`;
const searchPattern = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
const matches = (pattern: string) => `m.deleted_at IS NULL AND LOWER(${commentSearchBodySql("m")}) LIKE LOWER(${pattern}) ESCAPE '\\'`;

/** Points each result at its first matching message. */
async function attachSearchMatches(q: Query, items: CommentThreadDetail[], text: string) {
  if (!items.length) return;
  const { params, bind, list } = parameters();
  const byThread = new Map(items.map(item => [item.thread.id, item]));
  const rows = await q(`SELECT id,thread_id,body FROM (
    SELECT m.id,m.thread_id,${commentSearchBodySql("m")} AS body,
      ROW_NUMBER() OVER (PARTITION BY m.thread_id ORDER BY m.created_at,m.id) AS place
    FROM comment_messages m WHERE m.thread_id IN (${list([...byThread.keys()])}) AND ${matches(bind(searchPattern(text)))}
  ) ranked WHERE place=1`, params);
  const term = text.toLowerCase();
  for (const { id, thread_id, body } of rows) {
    const item = byThread.get(String(thread_id));
    if (!item) continue;
    const source = String(body), offset = Math.max(0, source.toLowerCase().indexOf(term) - 60);
    const excerpt = [...source.slice(offset)].slice(0, 240).join("");
    item.searchMatch = { messageId: String(id), excerpt: offset ? "…" + excerpt : excerpt };
  }
}
