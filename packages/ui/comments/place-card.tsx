import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "../cn";
import type { PreviewPlace } from "@reslope/contracts/discussions/contracts";
import { cardBox, cardStage, type Box, type CardSide } from "./core/panel";
import { PIN } from "./core/pins";
import { bodyText, cardSurface } from "./classes";
import type { CommentPlaces } from "./use-comment-preview";
import "./motion.css";

/* The script below sets left, top and max-height. */
const cardClass = cn("place-card fixed top-0 left-0 z-[calc(var(--layer-overlay)+1)] flex w-[min(360px,calc(100vw-var(--space-4)))] flex-col rounded-xl", cardSurface, bodyText,
  "animate-[place-card-enter_var(--duration-fast)_var(--ease-out)]");

const none: PreviewPlace[] = [];
const nowhere = { subscribe: () => () => {}, getState: () => none };
/** The places in the page as they move. Without a preview there are none. */
export function usePlaces(places: CommentPlaces | undefined) {
  const { subscribe, getState } = places ?? nowhere;
  return useSyncExternalStore(subscribe, getState, getState);
}

function dockOf(card: HTMLElement) {
  const page = card.closest<HTMLElement>("[data-floating]"), side = page?.dataset.dock;
  return side === "left" || side === "right" ? { side, width: parseFloat(page!.style.getPropertyValue("--activity-dock")) || 0 } as const : null;
}

/** A card over the page that stands next to one place and follows it. While the place is out of sight the card stays where it is. */
export function PlaceCard({ places, id, position, label, children }: {
  places?: CommentPlaces; id: string;
  /** Where to start while the page has not told the place. */
  position?: { x: number; y: number } | null;
  label: string; children: ReactNode;
}) {
  const card = useRef<HTMLElement>(null);
  const kept = useRef<{ id: string; side: CardSide | null; held: boolean }>({ id, side: null, held: false });
  const place = usePlaces(places).find(({ threadId }) => threadId === id);
  const move = useRef(() => {});
  useLayoutEffect(() => {
    move.current = () => {
      const node = card.current, frame = places?.frame()?.getBoundingClientRect();
      if (!node) return;
      if (kept.current.id !== id) kept.current = { id, side: null, held: false };
      if (place && !place.seen && kept.current.held) return;
      const box: Box | null = place?.seen && frame
        ? { left: frame.left + place.x, top: frame.top + place.y, width: Math.max(place.width, Math.min(place.edge - place.x + PIN, frame.width - place.x)), height: Math.max(place.height, PIN) }
        : position ? { left: position.x, top: position.y, width: 0, height: 0 } : null;
      const stage = cardStage({ width: innerWidth, height: innerHeight }, dockOf(node));
      node.style.maxHeight = `${stage.height}px`;
      const { x, y, side } = cardBox({ stage, place: box, size: { width: node.offsetWidth, height: node.offsetHeight }, kept: kept.current.side });
      kept.current = { id, side, held: box !== null };
      node.style.left = `${Math.round(x)}px`;
      node.style.top = `${Math.round(y)}px`;
    };
    move.current();
  });
  useEffect(() => {
    const listening = new AbortController(), { signal } = listening, again = () => move.current();
    const size = new ResizeObserver(again), node = card.current!;
    size.observe(node);
    window.addEventListener("resize", again, { signal });
    // A docked panel slides the page aside.
    document.addEventListener("transitionend", again, { signal });
    const docked = new MutationObserver(again), page = node.closest("[data-floating]");
    if (page) docked.observe(page, { attributes: true, attributeFilter: ["data-dock", "style"] });
    return () => { listening.abort(); size.disconnect(); docked.disconnect(); };
  }, []);
  return <section ref={card} className={cardClass} aria-label={label}>{children}</section>;
}
