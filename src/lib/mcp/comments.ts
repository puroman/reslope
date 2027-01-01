import { createHash } from "node:crypto";
import type { z } from "zod";
import type { commentAnchorSchema } from "@reslope/contracts/discussions/contracts";
import type { CommentMention } from "@reslope/contracts/discussions/mention-types";
import { BadRequestError } from "@/lib/errors";
import type { callApi } from "./api";

type Dispatch = Parameters<typeof callApi>;
type Call = (op: Dispatch[1], args?: Dispatch[2]) => ReturnType<typeof callApi>;
type Anchor = z.infer<typeof commentAnchorSchema>;
export type Person = { user_id: string; label: string };
export type Discussion = { slug: string; version_id?: string; share_id?: string };
type Target = { file_path?: string; quote?: string; at?: number[] };

/** The same arguments give the same UUID, so a repeated call writes one comment. */
export function repeatableId(...parts: unknown[]) {
  const hex = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The discussion a call means. Without IDs it is the one comments_list shows: the current version, or the presented share. */
export async function locate(api: Call, { headers }: Request, { slug, version_id, share_id }: Discussion) {
  if (version_id && !headers.has("x-artifact-share")) return { versionId: version_id, ...(share_id && { shareId: share_id }) };
  const inspect = share_id && !headers.has("x-artifact-share");
  const { scope } = await api("comments_list", { slug, query: {
    limit: "1", ...(inspect && { aggregate: "true" }), ...(version_id && { versionId: version_id }), ...(share_id && { shareId: share_id }),
  } });
  const { versionId, entry } = scope as { versionId: string; entry: { kind: string; shareId?: string } };
  return { versionId, ...(entry.shareId && { shareId: entry.shareId }) };
}

async function discussionScope(api: Call, request: Request, place: Discussion) {
  const { versionId, shareId } = await locate(api, request, place);
  const { discussion } = await api("get", { slug: place.slug, query: { view: "metadata", controls: "reader", version_id: versionId } });
  const { siteId, filePath } = discussion as { siteId: string; filePath: string };
  return { scope: { siteId, versionId, entry: shareId ? { kind: "share", shareId } : { kind: "main" } }, filePath };
}

function anchorFor(filePath: string, { quote, at }: Target): Anchor {
  const target = { schemaVersion: 1 as const, filePath };
  if (quote !== undefined && at) throw new BadRequestError("Use quote for a web page or at for an image, not both");
  // The reader finds the passage by its words; only a browser knows more.
  if (quote !== undefined) return { kind: "html", ...target, selector: "html>body:nth-of-type(1)", quote: { exact: quote.replace(/\s+/g, " "), prefix: "", suffix: "" }, viewport: { width: 1, height: 1 } };
  if (!at) return { kind: "document", ...target };
  const [x, y, width, height] = at;
  if (at.length === 2) return { kind: "image", ...target, region: { kind: "point", point: { x, y } } };
  if (at.length === 4) return { kind: "image", ...target, region: { kind: "rect", rect: { x, y, width, height } } };
  throw new BadRequestError("at takes [x, y] or [x, y, width, height]");
}

/** Finds each @label in the text. The longest goes first, because "@Ann Lee" does not mention Ann. */
export function placeMentions(body: string, people: Person[] = []): CommentMention[] {
  const found: CommentMention[] = [];
  for (const { user_id, label } of [...people].sort((a, b) => b.label.length - a.label.length)) {
    const name = "@" + label;
    let start = body.indexOf(name);
    while (start >= 0 && (/[\p{L}\p{M}\p{N}_]$/u.test(body.slice(0, start)) || /^[\p{L}\p{M}\p{N}_]/u.test(body.slice(start + name.length)) ||
      found.some(other => start < other.end && other.start < start + name.length))) start = body.indexOf(name, start + 1);
    if (start < 0) throw new BadRequestError(`Write ${name} in the body where the mention belongs`);
    found.push({ userId: user_id, label, start, end: start + name.length });
  }
  return found.sort((a, b) => a.start - b.start);
}

export async function addComment(api: Call, request: Request, { slug, version_id, share_id, file_path, quote, at, body, mentions, attachment_ids, request_id }:
  Discussion & Target & { body: string; mentions?: Person[]; attachment_ids?: string[]; request_id?: string }) {
  const { scope, filePath } = await discussionScope(api, request, { slug, version_id, share_id });
  const comment = {
    scope, anchor: anchorFor(file_path ?? filePath, { quote, at }), ...(quote !== undefined && { uniqueQuote: true }),
    body, mentions: placeMentions(body, mentions), ...(attachment_ids && { attachmentIds: attachment_ids }),
  };
  return api("comment_add", { slug, body: { ...comment, clientRequestId: request_id ?? repeatableId("comment_add", comment) } });
}

export async function addImage(api: Call, request: Request, place: Discussion, { name, base64 }: { name: string; base64: string }) {
  const { scope } = await discussionScope(api, request, place);
  const form = new FormData();
  form.set("file", new File([Buffer.from(base64, "base64")], name));
  form.set("scope", JSON.stringify(scope));
  return api("comment_image_add", { slug: place.slug, body: form });
}

export async function summarize(api: Call, request: Request, { slug, aggregate, all_versions, ...ids }: Discussion & { aggregate: boolean; all_versions: boolean }) {
  const place = await locate(api, request, { slug, ...ids });
  const reach = reachOf({ aggregate, all_versions });
  const [permissions, overview] = await Promise.all([
    api("comment_permissions", { slug, query: place }), api("comments_overview", { slug, query: { ...place, ...reach } }),
  ]);
  const filters = permissions.canAggregate ? await api("comments_filters", { slug }) : null;
  return { dataTrust: "untrusted", slug, ...place, permissions, counts: overview.counts, open: overview.items, filters };
}

const reachOf = ({ aggregate, all_versions }: { aggregate: boolean; all_versions: boolean }) =>
  ({ ...(aggregate && { aggregate: "true" }), ...(all_versions && { history: "true" }) });

export async function listUnread(api: Call, request: Request, { slug, aggregate, all_versions, ...ids }: Discussion & { aggregate: boolean; all_versions: boolean }) {
  const place = await locate(api, request, { slug, ...ids });
  return { slug, ...place, ...await api("comments_unread", { slug, query: { ...place, ...reachOf({ aggregate, all_versions }) } }) };
}

export async function markRead(api: Call, request: Request, { slug, aggregate, all_versions, through, message_ids, ...ids }:
  Discussion & { aggregate: boolean; all_versions: boolean; through?: number; message_ids?: string[] }) {
  if ((through === undefined) === (message_ids === undefined)) throw new BadRequestError("Pass either through (snapshotAt from comments_unread) or message_ids");
  const { user } = await api("whoami");
  if (!user) throw Object.assign(new Error("Sign in as a person to save reading progress"), { statusCode: 401 });
  const place = await locate(api, request, { slug, ...ids });
  return { slug, ...place, ...await api("comments_mark_read", { slug, body: {
    ...place, ...(aggregate && { aggregate }), ...(all_versions && { history: true }), readerId: user.id, through, messageIds: message_ids,
  } }) };
}

/** What the caller may choose for one thread. Only editors may link a version, so others get none. */
export async function threadOptions(api: Call, slug: string, threadId: string) {
  const { following } = await api("comment_following", { slug, threadId });
  try {
    const { versions } = await api("comment_result_options", { slug, threadId });
    return { slug, threadId, following, canLinkResult: true, versions };
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode !== 403) throw error;
    return { slug, threadId, following, canLinkResult: false, versions: [] };
  }
}
