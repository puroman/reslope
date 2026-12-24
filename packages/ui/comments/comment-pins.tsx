import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { PenLine, Plus } from "lucide-react";
import { cn } from "../cn";
import { Avatar, Dot, Menu, MenuItem, Pressable } from "../design";
import { overlaySurface } from "../design/overlay";
import type { Pin } from "./core/overview";
import { DRAFT_PLACE, pinSpots } from "./core/pins";
import { bodyText, microText, quietText } from "./classes";
import { useLocale, useT } from "./locale";
import { dockOf, usePlaces } from "./place-card";
import { commentText, draftText, repliesLabel, timeAgo } from "./presentation";
import type { CommentPlaces } from "./use-comment-preview";

/* The page keeps its own colors in both themes, and most pages are light, so its marks look the same in both. */
const teal = "[--mark:var(--ring)] dark:[--mark:color-mix(in_oklch,var(--ring)_75%,black)]";
const pinFace = cn("relative grid size-7 place-items-center rounded-full rounded-es-sm bg-(--color-preview-light) outline-(--mark) shadow-[0_0_0_1px_--theme(--color-black/10%),0_2px_6px_--theme(--color-black/18%)]",
  "pointer-events-auto transition-[scale] duration-(--duration-fast) ease-(--ease-out) hover:scale-110 group-data-passive/pins:pointer-events-none",
  "group-data-active/pin:shadow-[0_0_0_2px_var(--mark),0_2px_6px_--theme(--color-black/18%)] group-data-resolved/pin:not-aria-expanded:opacity-60 group-data-faint/pin:not-aria-expanded:opacity-35");
/** Text that was not sent yet waits at its place. */
const draftFace = "outline-2 outline-dashed outline-(--color-avatar-2) text-(--color-avatar-2) focus-visible:outline-solid";
const pinClass = "comment-pin group/pin absolute top-0 left-0 translate-x-(--pin-left) translate-y-(--pin-top) focus-within:z-(--layer-raised) hover:z-(--layer-raised) data-active:z-(--layer-raised)";
const markClass = cn("absolute -right-1.5 -bottom-1.5 min-w-4 rounded-full border border-(--color-preview-light) px-1 text-center text-(--color-on-avatar)", microText);

/** Who wrote what, beside a pin that the pointer or the keyboard is on. */
const previewClass = cn("comment-pin-preview absolute top-0 left-[calc(100%+var(--space-2))] grid w-60 gap-0.5 px-3 py-2.5 data-left:right-[calc(100%+var(--space-2))] data-left:left-auto", overlaySurface,
  "invisible opacity-0 transition-opacity duration-(--duration-fast) peer-hover:visible peer-hover:opacity-100 peer-focus-visible:visible peer-focus-visible:opacity-100 [@media(hover:none)]:hidden");

/**
 * Draws who commented over the page in the preview. The page only knows where its comments are: names and texts stay here.
 * It cannot place a pin outside its own frame.
 */
export function CommentPins({ places, pins, faint, selectedId, shownVersion, unread, shown, passive, onChoose }: {
  places: CommentPlaces; pins: Pin[]; selectedId?: string; shownVersion: string; unread: ReadonlySet<string>;
  /** The comments that the filters of the list leave out. */
  faint: ReadonlySet<string>;
  /** False draws only the open comment. */
  shown: boolean;
  /** The reader is choosing a place, so presses go to the page. */
  passive: boolean;
  onChoose: (pin: Pin) => void;
}) {
  const t = useT(), locale = useLocale();
  const all = usePlaces(places), frame = places.frame();
  const [stage, setStage] = useState<HTMLElement | null>(null);
  // The frame may be replaced at any time, and with it the element around it.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setStage(places.frame()?.parentElement ?? null); });
  const [, setDocked] = useState("");
  useEffect(() => {
    const page = stage?.closest<HTMLElement>("[data-floating]");
    if (!page) return;
    const look = () => setDocked(JSON.stringify(dockOf(page))), watching = new MutationObserver(look);
    watching.observe(page, { attributes: true, attributeFilter: ["data-dock", "style"] });
    look();
    return () => watching.disconnect();
  }, [stage]);
  const known = useMemo(() => new Map(pins.map(pin => [pin.id, pin])), [pins]);
  if (!stage || !frame) return null;
  // A docked panel lies over the page. A pin that would be under it stands at its edge.
  const dock = dockOf(frame), room = dock?.side === "right" ? Math.min(frame.clientWidth, innerWidth - dock.width - frame.getBoundingClientRect().left) : frame.clientWidth;
  const drawn = all.filter(({ threadId }) => threadId === DRAFT_PLACE || threadId === selectedId || (shown && known.has(threadId)));
  const active = drawn.find(({ threadId }) => threadId === DRAFT_PLACE) ?? drawn.find(({ threadId }) => threadId === selectedId);
  const spots = pinSpots(drawn, { width: room, height: frame.clientHeight });
  const name = ({ draft, root }: Pin) => draft ? t("Draft") : root?.authorDisplayName || t("Participant");
  const says = ({ draft, root }: Pin) => draft ? draftText(draft, t) : commentText(root, t);
  return createPortal(<div className={cn("comment-workspace comment-pins group/pins pointer-events-none absolute top-(--pin-top) left-0 z-(--layer-raised) h-(--pin-height) w-full overflow-hidden", teal, bodyText)} data-passive={passive || undefined}
    style={{ "--pin-top": `${frame.offsetTop}px`, "--pin-height": `${frame.clientHeight}px` } as CSSProperties}>
    {active?.seen && <span className="comment-pin-place absolute top-(--pin-top) left-(--pin-left) h-(--pin-height) w-(--pin-width) rounded-t-sm border-b-2 border-(--mark) bg-brand/25" style={{ "--pin-left": `${active.x}px`, "--pin-top": `${active.y}px`, "--pin-width": `${active.width}px`, "--pin-height": `${active.height}px` } as CSSProperties} />}
    {spots.map(({ x, y, ids }) => {
      const key = ids[0]!, here = ids.flatMap(id => known.get(id) ?? []), [pin] = here;
      const at = { "--pin-left": `${x}px`, "--pin-top": `${y}px` } as CSSProperties;
      if (ids.includes(DRAFT_PLACE)) return <span key={DRAFT_PLACE} className={pinClass} data-active style={at}><span className={cn(pinFace, "text-(--color-avatar-2)")}><Plus size={16} /></span></span>;
      if (!pin) return null;
      const { root, draft } = pin, other = pin.versionId !== shownVersion && pin.version;
      const face = draft ? <PenLine size={14} /> : <Avatar name={name(pin)} participantId={root?.authorUserId} src={root?.authorAvatarUrl} size="md" decorative />;
      const fresh = here.some(({ id }) => unread.has(id)), label = `${draft ? t("Unsent comment") : t("Comment by {name}", { name: name(pin) })}: ${says(pin)}`;
      const marks = <>
        {face}
        {here.length > 1 && <b className={cn(markClass, "bg-(--color-avatar-2)")}>{here.length}</b>}
        {fresh && <span className="absolute -top-0.5 -right-0.5 flex rounded-full bg-(--color-preview-light) p-0.5"><Dot label={t("Unread")} /></span>}
        {other && here.length === 1 && <small className={cn(markClass, "bg-(--color-tooltip)")}>{t("v{n}", { n: other })}</small>}
      </>;
      const active = ids.includes(selectedId ?? "") || undefined;
      return <span key={key} className={pinClass} data-active={active} data-resolved={here.every(({ resolved }) => resolved) || undefined}
        data-faint={here.every(({ id }) => faint.has(id)) || undefined} style={at}>
        {here.length > 1 ? <Menu side="left" align="start" trigger={<Pressable className={cn(pinFace, draft && draftFace)} data-pin={key} aria-label={t("{count} comments here", { count: here.length })}>{marks}</Pressable>}>
          {here.map(item => <MenuItem key={item.id} label={name(item)} description={says(item).slice(0, 90)} onClick={() => onChoose(item)} />)}
        </Menu> : <>
          <Pressable className={cn("peer", pinFace, draft && draftFace)} data-pin={key} aria-label={label} aria-expanded={Boolean(active)} onClick={() => onChoose(pin)}>{marks}</Pressable>
          {!active && <span className={previewClass} data-left={x > room / 2 || undefined} aria-hidden="true">
            <span className={quietText}><b className={cn("font-medium text-foreground", bodyText)}>{name(pin)}</b> {root && timeAgo(root.createdAt, t, locale)}</span>
            <span className="line-clamp-3 wrap-anywhere">{says(pin)}</span>
            {(pin.replies > 0 || pin.more) && <small className={quietText}>{repliesLabel(pin, t)}</small>}
          </span>}
        </>}
      </span>;
    })}
  </div>, stage);
}
