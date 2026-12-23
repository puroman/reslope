import type { CommentAnchor, CommentMessage, CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import type { Translator } from "@reslope/contracts/i18n";
import { commentTextParts } from "./format";

export function commentQuote(text: string, length = 30) {
  const line = text.trim().replace(/\s+/g, " ");
  let remaining = length;
  for (const { index } of new Intl.Segmenter().segment(line)) {
    if (remaining-- === 0) return line.slice(0, index) + "…";
  }
  return line;
}

const pageLabel = (anchor: CommentAnchor, t: Translator) => anchor.kind === "pdf" ? t("Page {page}", { page: anchor.page }) : null;
export const commentAnchorSource = (anchor: CommentAnchor, t: Translator) =>
  [anchor.filePath, pageLabel(anchor, t)].filter(Boolean).join(" · ");

export function commentAnchorLabel(anchor: CommentAnchor, excerpt: string | null | undefined, t: Translator, length?: number) {
  const quote = excerpt && commentQuote(excerpt, length);
  if (anchor.kind === "document") return [t("Comment on the whole file"), quote].filter(Boolean).join(" · ");
  return quote || (pageLabel(anchor, t) ?? anchor.filePath);
}

/** What a comment says without its formatting marks. */
export function commentText(message: CommentMessage | undefined, t: Translator) {
  const content = message?.content;
  if (content?.state !== "visible") return t("This comment was deleted.");
  if (!content.body) return t("Image attachment");
  return content.format === "lightweight" ? commentTextParts(content.body).map(part => part.text).join("") : content.body;
}
export function repliesOf({ messages }: CommentThreadDetail, t: Translator) {
  const { total, items, nextCursor } = messages, count = Math.max(0, (total ?? items.length) - 1), more = total === undefined && nextCursor;
  return count === 1 && !more ? t("1 reply") : t("{n} replies", { n: more ? `${count}+` : count });
}
