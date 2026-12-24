import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "../cn";
import type { PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { Button } from "../design";
import { cardBox, cardStage, type Box, type CardSide } from "./core/panel";
import { PIN } from "./core/pins";
import { bodyText, cardSurface } from "./classes";
import { useLeaving } from "./exit";
import { useT } from "./locale";
import type { CommentPlaces } from "./use-comment-preview";
import "./motion.css";

/* The script below sets left, top and max-height. */
const cardClass = cn("place-card fixed top-0 left-0 z-[calc(var(--layer-overlay)+1)] flex w-[min(360px,calc(100vw-var(--space-4)))] flex-col rounded-xl", cardSurface, bodyText,
  "transition-[opacity,scale,visibility] duration-(--duration-fast) ease-(--ease-out) starting:scale-98 starting:opacity-0 in-data-leaving:scale-98 in-data-leaving:opacity-0");

/** How long the page may take to scroll to the place before the card opens without it. */
const ARRIVAL = 900;

const none: PreviewPlace[] = [];
const nowhere = { subscribe: () => () => {}, getState: () => none };
/** The places in the page as they move. Without a preview there are none. */
export function usePlaces(places: CommentPlaces | undefined) {
  const { subscribe, getState } = places ?? nowhere;
  return useSyncExternalStore(subscribe, getState, getState);
}

/** The docked panel over the page that holds this element. */
export function dockOf(within: Element) {
  const page = within.closest<HTMLElement>("[data-floating]"), side = page?.dataset.dock;
  return side === "left" || side === "right" ? { side, width: parseFloat(page!.style.getPropertyValue("--activity-dock")) || 0 } as const : null;
}

/** The card fades while its place is away, and a small button at the same edge brings both back. */
const awayClass = "data-away:invisible data-away:opacity-0 data-arriving:pointer-events-none data-arriving:opacity-0";
const returnClass = cn("place-return fixed left-(--return-left) z-[calc(var(--layer-overlay)+1)] rounded-full", cardSurface,
  "data-[to=up]:top-[calc(var(--reader-top,0px)+var(--space-2))] data-[to=down]:bottom-2 animate-[place-card-enter_var(--duration-fast)_var(--ease-out)]");

const bars = (within: Element) => [...within.closest("[data-floating]")?.querySelectorAll<HTMLElement>(".reader-header, .reader-artifact-status") ?? []];
/** Where the bar and the strip under it end now. They move while they come and go. */
export const barEnd = (within: Element) => Math.max(0, ...bars(within).map(bar => bar.getBoundingClientRect().bottom));
/** Where they end while they are there. */
export const barRest = (within: Element) => Math.max(0, ...bars(within).map(bar => bar.offsetTop + bar.offsetHeight));

/** A card over the page that stands next to one place, follows it, and leaves and returns with it. */
export function PlaceCard({ places, id, position, label, stays, onReturn, children }: {
  places?: CommentPlaces; id: string;
  /** Where to start while the page has not told the place. */
  position?: { x: number; y: number } | null;
  label: string;
  /** The reader is writing here, so the card waits at the edge where its place left. */
  stays: boolean;
  /** Scrolls the page back to the place. */
  onReturn?: () => void;
  children: ReactNode;
}) {
  const t = useT(), leaving = useLeaving();
  const card = useRef<HTMLElement>(null);
  const fresh = (): { id: string; side: CardSide | null; held: boolean; form: string; late: boolean } => ({ id, side: null, held: false, form: "", late: false });
  const kept = useRef(fresh());
  const place = usePlaces(places).find(({ threadId }) => threadId === id);
  /** Which way the place went, and where the card was. `null`: the page is still on its way to the place. */
  const [away, setAway] = useState<{ id: string; to: "up" | "down" | null; left: number } | null>(null);
  const gone = away?.id === id && !stays ? away : null;
  const move = useRef(() => {});
  useLayoutEffect(() => {
    move.current = () => {
      const node = card.current, frame = places?.frame()?.getBoundingClientRect();
      if (!node || leaving) return;
      if (kept.current.id !== id) kept.current = fresh();
      const { held, side, form, late } = kept.current;
      const top = barEnd(node), dock = dockOf(node), stage = cardStage({ width: innerWidth, height: innerHeight }, dock, top);
      node.style.maxHeight = `${stage.height}px`;
      if (place && frame && !place.seen && held) {
        const to = place.y + place.height / 2 < frame.height / 2 ? "up" : "down";
        setAway(before => before?.id === id && before.to === to ? before : { id, to, left: node.offsetLeft });
        return;
      }
      if (place && !place.seen && !held && !late && !stays) {
        setAway(before => before?.id === id && before.to === null ? before : { id, to: null, left: 0 });
        return;
      }
      setAway(null);
      const box: Box | null = place?.seen && frame
        ? { left: frame.left + place.x, top: frame.top + place.y, width: Math.max(place.width, Math.min(place.edge - place.x + PIN, frame.width - place.x)), height: Math.max(place.height, PIN) }
        : position ? { left: position.x, top: position.y, width: 0, height: 0 } : null;
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      // Only a new size of the card or the window lets it look for another side.
      const now = JSON.stringify([size, innerWidth, innerHeight, dock, box === null]), next = cardBox({ stage, place: box, size, kept: side, scrolling: now === form });
      kept.current = { id, side: next.side, held: box !== null, form: now, late };
      node.style.left = `${Math.round(next.x)}px`;
      node.style.top = `${Math.round(next.y)}px`;
    };
    move.current();
  });
  useEffect(() => {
    const listening = new AbortController(), { signal } = listening, again = () => move.current();
    const size = new ResizeObserver(again), node = card.current!;
    size.observe(node);
    window.addEventListener("resize", again, { signal });
    // The bar slides away, and the reader changes the width of a docked panel.
    document.addEventListener("transitionend", again, { signal });
    const page = node.closest<HTMLElement>("[data-floating]");
    const docked = new MutationObserver(again);
    if (page) docked.observe(page, { attributes: true, attributeFilter: ["data-dock", "style"] });
    return () => { listening.abort(); size.disconnect(); docked.disconnect(); };
  }, []);
  const arriving = gone?.to === null;
  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(() => { kept.current.late = true; move.current(); }, ARRIVAL);
    return () => clearTimeout(timer);
  }, [arriving, id]);
  const Arrow = gone?.to === "up" ? ArrowUp : ArrowDown;
  return <>
    <section ref={card} className={cn(cardClass, awayClass)} data-away={gone?.to ? true : undefined} data-arriving={arriving || undefined} aria-label={label}>{children}</section>
    {gone?.to && onReturn && <Button variant="secondary" size="sm" className={returnClass} data-to={gone.to} style={{ "--return-left": `${gone.left}px` } as CSSProperties} onClick={onReturn}>
      <Arrow />{t("Back to the comment")}</Button>}
  </>;
}
