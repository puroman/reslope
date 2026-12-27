import { MessageCircle } from "lucide-react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { Button, Dot } from "../design";
import { NewsBadge } from "./activity-dot";
import { barButton } from "./classes";
import type { LikesState } from "./core/likes";
import { useT } from "./locale";
import { LoveButton } from "./love-button";

export interface ReaderActionsProps {
  slot?: HTMLElement | null;
  /** The slot is folded into the reader's button, so the heart comes last and the news have a number. */
  folded: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  /** Null for a person who may neither read nor write here, undefined while nobody knows. */
  comments?: { shown: boolean; open: number | null; total: number; unread: number; news: boolean; press: () => void } | null;
  like?: LikesState & { onPress: () => Promise<boolean> };
}

/** Comments and the heart, beside the reader's own buttons. In the desktop app `apps/web/src/desktop/reader-actions.tsx` takes this place. */
export function ReaderActions({ slot, folded, trigger, comments, like }: ReaderActionsProps) {
  const t = useT();
  if (!slot) return null;
  const love = like && <LoveButton {...like} />, count = comments?.open ?? comments?.total ?? 0;
  return createPortal(<>
    {!folded && love}
    {comments && <Button variant="ghost" size="sm" className={barButton} ref={trigger} aria-label={t("Comments")} aria-expanded={comments.shown} title={t("Comments")}
      aria-description={[t(count === 1 ? "1 open comment" : "{n} open comments", { n: count }), comments.unread > 0 && t("{n} unread", { n: comments.unread })].filter(Boolean).join(", ")}
      onClick={comments.press}>
      <MessageCircle size={16} /><span className="max-sm:truncate">{count}</span>{folded ? comments.unread > 0 && <NewsBadge count={comments.unread} /> : comments.news && <Dot label={t("Unread")} />}</Button>}
    {folded && love}
  </>, slot);
}
