import { describeCommentPermissions, managesShareDiscussions } from "@/lib/comments/permissions";
import type { CommentScope } from "@reslope/contracts/discussions/contracts";
import { fail, parameters, selectThreads, spaceDTO, type DiscussionViewer, type Query } from "./model";

type Bind = ReturnType<typeof parameters>["bind"];

/** A thread the viewer may open. Anything else looks the same as a thread that does not exist. */
export async function openThread(q: Query, viewer: DiscussionViewer, id: string) {
  const [found] = await selectThreads(q, "WHERE t.id=$1", [id], await viewer.nameColumn());
  if (!found || found.space.siteId !== viewer.site.id) return fail(404, "Discussion not found");
  return { found, access: await readAccess(viewer, found.space) };
}

export async function readAccess(viewer: DiscussionViewer, scope: CommentScope) {
  const access = await viewer.access(scope);
  if (!describeCommentPermissions(access).canRead) fail(404, "Discussion not found");
  return access;
}

/**
 * The spaces a list, a count or an unread total may draw from, as SQL over `s`. An aggregate holds
 * the threads its viewer can open one by one.
 */
export async function visibleSpaces(
  q: Query, viewer: DiscussionViewer, bind: Bind, scope: CommentScope, reach: "version" | "history" | "aggregate",
) {
  const access = await readAccess(viewer, scope);
  const site = `s.site_id=${bind(viewer.site.id)}`;
  if (reach === "aggregate") {
    if (!describeCommentPermissions(access).canAggregate) fail(404, "Discussion not found");
    if (!managesShareDiscussions(access)) return { access, where: `${site} AND (s.kind='main' OR ${await receivedSpaces(q, viewer, bind)})` };
    if (access.managementRole || access.permissions.includes("site.history.read")) return { access, where: site };
    const current = [viewer.site.currentVersionId, viewer.site.officialVersionId ?? null].map(bind);
    return { access, where: `${site} AND (s.kind='main' OR s.version_id IN (${current.join(",")}))` };
  }
  const entry = scope.entry.kind === "main" ? "s.kind='main'" : `s.share_id=${bind(scope.entry.shareId)}`;
  return { access, where: `${site} AND ${entry}${reach === "history" ? "" : ` AND s.version_id=${bind(scope.versionId)}`}` };
}

/** Who wrote the threads an aggregate can hold, and which links they may come from. */
export async function aggregateSources(q: Query, viewer: DiscussionViewer) {
  const { params, bind } = parameters();
  const main: CommentScope = { siteId: viewer.site.id, versionId: viewer.site.currentVersionId, entry: { kind: "main" } };
  const { access, where } = await visibleSpaces(q, viewer, bind, main, "aggregate");
  const authors = await q(`SELECT DISTINCT u.id,${await viewer.nameColumn()} AS name FROM comment_threads t JOIN comment_spaces s ON s.id=t.space_id JOIN users u ON u.id=t.created_by WHERE ${where} ORDER BY u.id`, params);
  const joined = managesShareDiscussions(access) ? null
    : new Set((await q(`SELECT DISTINCT s.share_id FROM comment_spaces s WHERE ${where} AND s.kind='share'`, params)).map(row => row.share_id));
  return {
    authors: authors.map(row => ({ id: String(row.id), label: row.name == null ? null : String(row.name) })),
    includesShare: (shareId: string) => !joined || joined.has(shareId),
  };
}

/** Share discussions an editor joined through their link. The receipt only nominates; access decides. */
async function receivedSpaces(q: Query, viewer: DiscussionViewer, bind: Bind) {
  const rows = await q(`SELECT s.* FROM comment_spaces s WHERE s.site_id=$1 AND s.kind='share' AND s.share_id IN (
      SELECT sp.share_id FROM share_access_receipts r JOIN comment_spaces sp ON sp.id=r.space_id
      WHERE r.user_id=$2 AND r.revoked_at IS NULL AND r.expires_at>$3)`,
  [viewer.site.id, viewer.userId, Date.now()]);
  const open: string[] = [];
  for (const space of rows.map(spaceDTO)) {
    if (describeCommentPermissions(await viewer.access(space)).canRead) open.push(bind(space.id));
  }
  return open.length ? `s.id IN (${open.join(",")})` : "1=0";
}
