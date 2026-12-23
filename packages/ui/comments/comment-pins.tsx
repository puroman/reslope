import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Plus } from "lucide-react";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { Avatar, Dot, Menu, MenuItem, Pressable } from "../design";
import { relTime } from "../rel-time";
import { DRAFT_PLACE, pinSpots } from "./core/pins";
import { useLocale, useT } from "./locale";
import { usePlaces } from "./place-card";
import { commentText, repliesOf } from "./presentation";
import type { CommentPlaces } from "./use-comment-preview";
import "./comment-pins.css";

/**
 * Draws who commented over the page in the preview. The page only knows where its comments are: names and texts stay here.
 * It cannot place a pin outside its own frame.
 */
export function CommentPins({ places, rows, selectedId, shownVersion, unread, shown, passive, onChoose }: {
  places: CommentPlaces; rows: CommentThreadDetail[]; selectedId?: string; shownVersion: string; unread: ReadonlySet<string>;
  /** False draws only the open comment. */
  shown: boolean;
  /** The reader is choosing a place, so presses go to the page. */
  passive: boolean;
  onChoose: (detail: CommentThreadDetail) => void;
}) {
  const t = useT(), locale = useLocale();
  const all = usePlaces(places), frame = places.frame();
  const [stage, setStage] = useState<HTMLElement | null>(null);
  // The frame may be replaced at any time, and with it the element around it.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setStage(places.frame()?.parentElement ?? null); });
  const details = useMemo(() => new Map(rows.map(row => [row.thread.id, row])), [rows]);
  if (!stage || !frame) return null;
  const known = all.filter(({ threadId }) => threadId === DRAFT_PLACE || threadId === selectedId || (shown && details.has(threadId)));
  const active = known.find(({ threadId }) => threadId === DRAFT_PLACE) ?? known.find(({ threadId }) => threadId === selectedId);
  const spots = pinSpots(known, { width: frame.clientWidth, height: frame.clientHeight });
  const name = (detail: CommentThreadDetail) => detail.messages.items[0]?.authorDisplayName || t("Participant");
  return createPortal(<div className="comment-workspace comment-pins" data-passive={passive || undefined}
    style={{ "--pin-top": `${frame.offsetTop}px`, "--pin-height": `${frame.clientHeight}px` } as CSSProperties}>
    {active?.seen && <span className="comment-pin-place" style={{ "--pin-left": `${active.x}px`, "--pin-top": `${active.y}px`, "--pin-width": `${active.width}px`, "--pin-height": `${active.height}px` } as CSSProperties} />}
    {spots.map(({ x, y, ids }) => {
      const key = ids[0]!, here = ids.flatMap(id => details.get(id) ?? []), [detail] = here;
      const at = { "--pin-left": `${x}px`, "--pin-top": `${y}px` } as CSSProperties;
      if (ids.includes(DRAFT_PLACE)) return <span key={DRAFT_PLACE} className="comment-pin" data-active style={at}><span className="comment-pin-new"><Plus size={16} /></span></span>;
      if (!detail) return null;
      const root = detail.messages.items[0], other = detail.space.versionId !== shownVersion && detail.originalVersion;
      const face = <Avatar name={name(detail)} participantId={root?.authorUserId} src={root?.authorAvatarUrl} size="md" decorative />;
      const fresh = here.some(({ thread }) => unread.has(thread.id)), label = `${t("Comment by {name}", { name: name(detail) })}: ${commentText(root, t)}`;
      const marks = <>
        {face}
        {here.length > 1 && <b className="comment-pin-count">{here.length}</b>}
        {fresh && <span className="comment-pin-news"><Dot label={t("Unread")} /></span>}
        {other && here.length === 1 && <small className="comment-pin-version">{t("v{n}", { n: other.number })}</small>}
      </>;
      const active = ids.includes(selectedId ?? "") || undefined;
      return <span key={key} className="comment-pin" data-active={active} data-resolved={here.every(({ thread }) => thread.resolution.status === "resolved") || undefined} style={at}>
        {here.length > 1 ? <Menu side="left" align="start" trigger={<Pressable data-pin={key} aria-label={t("{count} comments here", { count: here.length })}>{marks}</Pressable>}>
          {here.map(item => <MenuItem key={item.thread.id} label={name(item)} description={commentText(item.messages.items[0], t).slice(0, 90)} onClick={() => onChoose(item)} />)}
        </Menu> : <>
          <Pressable data-pin={key} aria-label={label} aria-expanded={Boolean(active)} onClick={() => onChoose(detail)}>{marks}</Pressable>
          {!active && <span className="comment-pin-preview" data-left={x > frame.clientWidth / 2 || undefined} aria-hidden="true">
            <span><b>{name(detail)}</b> {root && relTime(root.createdAt, t, locale)}</span>
            <span className="comment-pin-text">{commentText(root, t)}</span>
            {detail.messages.items.length > 1 && <small>{repliesOf(detail, t)}</small>}
          </span>}
        </>}
      </span>;
    })}
  </div>, stage);
}
