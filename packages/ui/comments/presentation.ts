import type { CommentAnchor } from "@reslope/contracts/discussions/contracts";
import type { Translator } from "@reslope/contracts/i18n";

export function commentQuote(text: string) {
  const line = text.trim().replace(/\s+/g, " ");
  let remaining = 30;
  for (const { index } of new Intl.Segmenter().segment(line)) {
    if (remaining-- === 0) return line.slice(0, index) + "…";
  }
  return line;
}

const pageLabel = (anchor: CommentAnchor, t: Translator) => anchor.kind === "pdf" ? t("Page {page}", { page: anchor.page }) : null;
export const commentAnchorSource = (anchor: CommentAnchor, t: Translator) =>
  [anchor.filePath, pageLabel(anchor, t)].filter(Boolean).join(" · ");

export function commentAnchorLabel(anchor: CommentAnchor, excerpt: string | null | undefined, t: Translator) {
  const quote = excerpt && commentQuote(excerpt);
  if (anchor.kind === "document") return [t("Comment on the whole file"), quote].filter(Boolean).join(" · ");
  return quote || (pageLabel(anchor, t) ?? anchor.filePath);
}
