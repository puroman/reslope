import type { CommentAnchor, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";

/** `unavailable`: the page does not answer. Until a page answers, `filePath` is the one that was opened last. */
export interface PreviewState { ready: boolean; unavailable: boolean; filePath: string | null }
/** A version that is not the current one, and the file its paged documents show in. */
export interface OlderVersion { versionId: string; entry: string; packagePaths: boolean }
/** A page to show, and the comment to point at once it shows. */
export interface Goal {
  path: string;
  marker: { threadId: string; anchor: CommentAnchor } | null;
  /** The page was opened for this goal. It is not opened twice. */
  opened: boolean;
}

/** The PDF that the first page of a document artifact shows. A website that uses such a name for a linked PDF still opens its first page. */
const inEntry = /^(preview\.pdf|original\/.+)$/;
/** The goal that shows a comment. A document artifact shows its PDF in its first page, and a comment on a whole file has no place in it. */
export function goalOf({ thread: { id, anchor } }: CommentThreadDetail, { entry, packagePaths }: Pick<OlderVersion, "entry" | "packagePaths">): Goal {
  const path = anchor.kind === "pdf" && !packagePaths && inEntry.test(anchor.filePath) ? entry : anchor.filePath;
  return { path, marker: anchor.kind === "document" || anchor.kind === "pdf" ? null : { threadId: id, anchor }, opened: false };
}

/** What brings the preview closer to a goal. `lost`: nothing does. */
export function nextStep({ path, marker, opened }: Goal, { ready, unavailable, filePath }: PreviewState): "wait" | "open" | "arrived" | "lost" {
  const there = filePath === path;
  if (there && !unavailable) return ready ? "arrived" : "wait";
  // A page that does not answer is loaded again only when there is something to point at.
  return opened || (there && !marker) ? "lost" : "open";
}

/** Whether a comment can be looked up in another version. A place without its words could be anything there. */
export const carries = (anchor: CommentAnchor) => anchor.kind === "html" ? Boolean(anchor.quote?.exact) : anchor.kind === "image";

/** The comment that an address names. */
export function linkedComment(hash: string, search: string): string | undefined {
  const id = new URLSearchParams(hash.replace(/^#/, "")).get("comment") || new URLSearchParams(search).get("thread");
  return id && /^[\w-]{1,128}$/.test(id) ? id : undefined;
}
/** The address of a comment: in the overview of all discussions when `overview` is its path, else on the page the reader is on. */
export function commentLink(here: string, id: string, overview: string | null): string {
  const url = new URL(here);
  if (overview !== null) { url.pathname = overview; url.search = "comments=all"; }
  url.hash = String(new URLSearchParams({ comment: id }));
  return url.href;
}
