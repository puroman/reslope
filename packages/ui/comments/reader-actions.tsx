import { MessageCircle } from "lucide-react";
import { useEffect, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Button, Dot } from "../design";
import { NewsBadge } from "./activity-dot";
import { barButton } from "./classes";
import type { LikesState } from "./core/likes";
import { useT } from "./locale";
import { LoveButton } from "./love-button";

interface Comments { shown: boolean; open: number | null; total: number; unread: number; news: boolean; press: () => void }
export interface ReaderActionsProps {
  slot?: HTMLElement | null;
  /** The slot is folded into the reader's button, so the heart comes last and the news have a number. */
  folded: boolean;
  /** The reader has a bar, which draws them itself. */
  bar?: boolean;
  trigger: RefObject<HTMLButtonElement | null>;
  /** Null for a person who may neither read nor write here, undefined while nobody knows. */
  comments?: Comments | null;
  like?: LikesState & { onPress: () => Promise<boolean> };
}

type Discussion = Partial<Pick<ReaderActionsProps, "comments" | "like" | "trigger">>;
const none: Discussion = {};
let discussion = none;
const listeners = new Set<() => void>();
/** Comments and likes are known deep inside the discussion. The bar of the reader takes them from here. */
export const discussions = {
  get: () => discussion,
  set(next = none) { discussion = next; for (const changed of listeners) changed(); },
  subscribe(changed: () => void) { listeners.add(changed); return () => { listeners.delete(changed); }; },
};

/** `counted`: the number stands there also when it is 0, and the news have one of their own. */
export function CommentsButton({ comments, trigger, counted = false, badge = true }: { comments: Comments; trigger?: ReaderActionsProps["trigger"]; counted?: boolean; badge?: boolean }) {
  const t = useT(), count = comments.open ?? comments.total, number = counted || count > 0;
  const face = <><MessageCircle size={16} />{number && <span className="max-sm:truncate">{count}</span>}{badge ? comments.unread > 0 && <NewsBadge count={comments.unread} /> : comments.news && <Dot label={t("Unread")} />}</>;
  const own = { variant: "ghost", size: "sm", ref: trigger, "aria-label": t("Comments"), "aria-expanded": comments.shown, title: t("Comments"), onClick: comments.press,
    "aria-description": [t(count === 1 ? "1 open comment" : "{n} open comments", { n: count }), comments.unread > 0 && t("{n} unread", { n: comments.unread })].filter(Boolean).join(", ") } as const;
  return number ? <Button {...own} className={barButton}>{face}</Button> : <Button {...own} iconOnly className="relative">{face}</Button>;
}

function Told({ comments, like, trigger }: ReaderActionsProps) {
  useEffect(() => { discussions.set({ comments, like, trigger }); });
  useEffect(() => () => discussions.set(), []);
  return null;
}

/** Comments and the heart, beside the reader's own buttons. */
export function ReaderActions(props: ReaderActionsProps) {
  const { slot, folded, bar, trigger, comments, like } = props;
  if (bar) return <Told {...props} />;
  if (!slot) return null;
  const love = like && <LoveButton {...like} />;
  return createPortal(<>
    {!folded && love}
    {comments && <CommentsButton comments={comments} trigger={trigger} counted badge={folded} />}
    {folded && love}
  </>, slot);
}
