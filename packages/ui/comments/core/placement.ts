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

/** The goal that shows a comment. A page of a paged document has no file of its own, and a comment on a whole file has no place in it. */
export function goalOf({ thread: { id, anchor } }: CommentThreadDetail, entry: string): Goal {
  return { path: anchor.kind === "pdf" ? entry : anchor.filePath, marker: anchor.kind === "document" ? null : { threadId: id, anchor }, opened: false };
}

/** What brings the preview closer to a goal. `lost`: nothing does. */
export function nextStep({ path, marker, opened }: Goal, { ready, unavailable, filePath }: PreviewState): "wait" | "open" | "arrived" | "lost" {
  const there = filePath === path;
  if (there && !unavailable) return ready ? "arrived" : "wait";
  // A page that does not answer is loaded again only when there is something to point at.
  return opened || (there && !marker) ? "lost" : "open";
}

/** Whether a comment can be looked up in another version. A place without its words could be anything there. */
export const carries = (anchor: CommentAnchor) => anchor.kind === "html" ? Boolean(anchor.quote?.exact) : anchor.kind !== "document";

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
