import { Pressable } from "@reslope/ui/design";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Ellipsis } from "lucide-react";
import { cn } from "@reslope/ui/cn";
import { useUi } from "@reslope/ui/runtime";

const storageKey = "reslope:reader-indicator";
type Spot = { side: "left" | "right"; height: number };

/** Where the button and the controls stand: at the bottom, or where the reader dragged the button to. */
export function useReaderSpot() {
  const [spot, setSpot] = useState<Spot>();
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (["left", "right"].includes(stored?.side) && Number.isFinite(stored.height)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSpot(stored);
      }
    } catch { /* Device storage is optional. */ }
    setPlaced(true);
  }, []);
  function move(next: Spot) {
    setSpot(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* optional */ }
  }
  return { spot, placed, move };
}

export const spotHeight = (spot?: Spot) => spot && `${spot.height * 100}dvh`;

/* A side panel leaves them the room beside it, and on a phone it covers that room. The comments replace them. */
export const spotClass = cn("fixed z-(--layer-popover) bottom-(--spot-bottom) [--spot-size:var(--dot-hit)] data-[side=right]:right-(--spot-right)",
  "data-side:bottom-[clamp(var(--spot-bottom),calc(100dvh-var(--spot)-var(--dot-hit)/2),calc(100dvh-var(--spot-size)-max(var(--space-2),env(safe-area-inset-top))))]",
  "sm:in-data-reader-data:data-[side=right]:right-[calc(var(--reader-data-width)+var(--spot-right))] max-sm:in-data-reader-data:hidden",
  "in-[.fs-viewer:has(.comment-workspace[data-panel=open],.comment-workspace[data-thread]_.comment-composer-sheet)]:invisible",
  "bg-(--glass-strong) text-foreground shadow-(--shadow-md) outline-1 outline-transparent [backdrop-filter:var(--blur)] ring-1 ring-foreground/10",
  "transition-[opacity,scale] duration-(--duration-base) ease-(--ease-out) starting:scale-94 starting:opacity-0");
const buttonClass = cn("reader-toggle reader-indicator group/dot flex h-(--dot-hit) min-w-(--dot-hit) cursor-grab touch-none items-center justify-center gap-2 rounded-full text-sm/5 font-medium whitespace-nowrap hover:bg-card",
  "has-[.reader-word,.indicator-open]:ps-4 has-[.reader-word,.indicator-open]:pe-3 [&>svg]:size-5",
  "data-[side=left]:left-(--spot-left) max-sm:not-data-side:right-(--spot-right) sm:not-data-side:left-1/2 sm:not-data-side:-translate-x-1/2 sm:in-data-reader-data:not-data-side:left-[calc((100vw-var(--reader-data-width))/2)]",
  "data-dragging:top-[calc(var(--dot-y)-var(--dot-hit)/2)]! data-dragging:right-auto! data-dragging:bottom-auto! data-dragging:left-(--dot-x)! data-dragging:-translate-x-1/2! data-dragging:cursor-grabbing data-dragging:shadow-(--shadow-lg)",
  "not-data-placed:invisible");

/** All that stands over an artifact at rest. The comments fill the slot with their number and their news. */
export function ReaderIndicator({ toggle, slot, open, word, spot, placed, move }: ReturnType<typeof useReaderSpot> & {
  toggle: RefObject<HTMLButtonElement | null>; slot: (element: HTMLSpanElement | null) => void; open: () => void;
  /** What a reader has to know about this version before anything else. */
  word?: string;
}) {
  const { t } = useUi();
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const moved = useRef(false);
  const name = t("Show artifact actions");
  return <Pressable ref={toggle} className={cn(spotClass, buttonClass)} data-side={spot?.side} data-dragging={drag ? "" : undefined} data-half={spot && spot.height <= .5 ? "top" : "bottom"} data-placed={placed || undefined}
    style={{ "--spot": spotHeight(spot), "--dot-x": drag ? `${drag.x}px` : undefined, "--dot-y": drag ? `${drag.y}px` : undefined } as CSSProperties}
    aria-expanded={false} aria-label={word ? `${word}. ${name}` : name} aria-describedby="reader-news" aria-controls="reader-tools"
    onPointerDown={e => {
      if (e.button !== 0 || start.current) return;
      start.current = { x: e.clientX, y: e.clientY, pointer: e.pointerId }; moved.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      if (start.current?.pointer !== e.pointerId ||
          (!moved.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) < 5)) return;
      moved.current = true; setDrag({ x: e.clientX, y: e.clientY });
    }}
    onPointerUp={e => {
      if (start.current?.pointer !== e.pointerId) return;
      if (moved.current) move({ side: e.clientX < innerWidth / 2 ? "left" : "right", height: Math.min(1, Math.max(0, e.clientY / innerHeight)) });
      start.current = null; setDrag(null);
    }}
    onLostPointerCapture={e => { if (start.current?.pointer === e.pointerId) { start.current = null; setDrag(null); } }}
    onClick={e => { if (!e.detail || !moved.current) open(); moved.current = false; }}>
    {word && <span className="reader-word">{word}</span>}
    <span id="reader-news" className="indicator-content pointer-events-none inline-flex items-center empty:hidden" ref={slot} />
    <Ellipsis aria-hidden="true" />
  </Pressable>;
}
