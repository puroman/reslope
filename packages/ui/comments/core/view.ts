import type { CommentAnchor, CommentScope, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { sameCommentScope, type CommentPermissions } from "@reslope/contracts/discussions/permissions";

/** What the server says about the person reading. */
export type ReaderAccess = CommentPermissions & {
  userId: string | null; isAuthenticated: boolean; needsLogin: boolean; canReadVersions: boolean;
};

export interface ListFilters {
  search: string;
  status: "" | "open" | "resolved";
  /** "page" follows the page from top to bottom; the server lists by activity then. */
  sort: "page" | "activity" | "newest" | "oldest";
  tab: "all" | "unread" | "answered";
}
/** What the list shows first: everything that is still open. */
export const openOnes: ListFilters = { search: "", status: "open", sort: "page", tab: "all" };
/** Whether some discussions of a status may be left out; the sort order never hides any. */
export const hidesSome = ({ search, tab }: ListFilters) => search !== "" || tab !== "all";

export const isMain = (scope: CommentScope) => scope.entry.kind === "main";
/** On the artifact's own page a manager sees the discussions of every share as well. */
export const seesEveryDiscussion = (scope: CommentScope, access: Pick<ReaderAccess, "canAggregate"> | null) =>
  isMain(scope) && Boolean(access?.canAggregate);

/** The main discussion continues across versions; a share's discussion stays with its version. */
const isMainHistory = (found: CommentScope, here: CommentScope) =>
  isMain(found) && isMain(here) && found.siteId === here.siteId;

/** Whether a discussion found through a link may be opened on this page. */
export const opensHere = (found: CommentScope, here: CommentScope, everyDiscussion: boolean) =>
  sameCommentScope(found, here) || isMainHistory(found, here) || (everyDiscussion && found.siteId === here.siteId);

export function scopeQuery(scope: CommentScope): Record<string, string> {
  return { versionId: scope.versionId, ...(scope.entry.kind === "share" && { shareId: scope.entry.shareId }) };
}

export interface ListRequest { everyDiscussion: boolean; query: Record<string, string> }
export function listRequest(scope: CommentScope, filters: ListFilters, access: ReaderAccess): ListRequest {
  const everyDiscussion = seesEveryDiscussion(scope, access);
  const query: Record<string, string> = {};
  if (everyDiscussion) {
    query.sort = filters.sort === "page" ? "activity" : filters.sort;
  } else {
    Object.assign(query, scopeQuery(scope));
    if (isMain(scope)) query.history = "true";
  }
  if (filters.search) query.q = filters.search;
  if (filters.status) query.status = filters.status;
  if (filters.tab === "answered") query.answered = "true";
  if (access.userId && filters.tab === "unread") query.unread = "true";
  return { everyDiscussion, query };
}

/** Whether a row that newer discussions pushed off the loaded pages still belongs in the list. */
export function stillListed(row: CommentThreadDetail, scope: CommentScope, filters: ListFilters, everyDiscussion: boolean) {
  if (filters.status && row.thread.resolution.status !== filters.status) return false;
  return everyDiscussion || sameCommentScope(row.space, scope) || isMainHistory(row.space, scope);
}

/** Comments from the top of the page to its end: first what is about a whole file, last what has no place on the page. */
export function pageOrder<T extends { id: string; anchor: CommentAnchor }>(items: T[], placed: readonly string[]): T[] {
  const order = new Map(placed.map((id, index) => [id, index]));
  const rank = ({ id, anchor }: T) => order.get(id) ?? (anchor.kind === "document" ? -1 : placed.length);
  return items.map(item => ({ item, at: rank(item) })).sort((a, b) => a.at - b.at).map(({ item }) => item);
}
export const alongPage = (rows: CommentThreadDetail[], placed: readonly string[]) =>
  pageOrder(rows.map(row => ({ id: row.thread.id, anchor: row.thread.anchor, row })), placed).map(({ row }) => row);
