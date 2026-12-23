import { Pressable } from "@reslope/ui/design";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { cn } from "@reslope/ui/cn";
import { useUi } from "@reslope/ui/runtime";

const storageKey = "reslope:reader-indicator";
/* Kept inside the safe area while it rests on an edge, and under the finger while it is dragged. */
/* It rests on the artifact, which stays light in the dark theme, so its edge is dark enough for both. */
const dotClass = cn("[--mark:var(--ring)] outline-(--mark) dark:[--mark:color-mix(in_oklch,var(--ring)_75%,black)]", "reader-toggle reader-indicator group/dot fixed z-(--layer-popover) grid size-(--dot-hit) cursor-grab touch-none place-items-center",
  "top-[clamp(max(var(--space-2),env(safe-area-inset-top)),calc(var(--dot-height)-var(--dot-hit)/2),calc(100dvh-var(--dot-hit)-max(var(--dot-edge),env(safe-area-inset-bottom))))]",
  "data-[side=left]:left-[max(var(--dot-edge),env(safe-area-inset-left))] data-[side=right]:right-[max(var(--dot-edge),env(safe-area-inset-right))]",
  "sm:in-data-reader-data:data-[side=right]:right-[calc(var(--reader-data-width)+var(--dot-edge))]",
  "data-dragging:top-[calc(var(--dot-y)-var(--dot-hit)/2)]! data-dragging:right-auto! data-dragging:left-[calc(var(--dot-x)-var(--dot-hit)/2)]! data-dragging:cursor-grabbing",
  "transition-[opacity,scale] duration-(--duration-base) ease-(--ease-out) not-data-placed:invisible not-data-placed:scale-92 not-data-placed:opacity-0");
/* The comments fill the slot with their news and look at the dot through `group/dot`. Empty, it is the plain dot.
   The ring that spreads from it stays invisible until an animation shows it. */
const slotClass = cn("indicator-content pointer-events-none relative grid place-items-center",
  "after:absolute after:inset-0 after:-z-1 after:rounded-full after:bg-brand after:opacity-0 after:content-['']",
  "empty:size-4.5 empty:rounded-full empty:bg-brand empty:shadow-[inset_0_0_0_1px_var(--mark),var(--shadow-sm)] empty:outline-3 empty:outline-(--color-accent-subtle)",
  "empty:[transition:scale_var(--duration-spring)_var(--ease-spring),filter_var(--duration-base)_var(--ease-out)] motion-reduce:empty:transition-none",
  "group-hover/dot:empty:scale-122 group-active/dot:empty:scale-82 group-active/dot:empty:duration-(--duration-instant) group-active/dot:empty:ease-(--ease-out)",
  "group-data-dragging/dot:empty:scale-124 group-data-dragging/dot:empty:filter-[drop-shadow(0_8px_16px_var(--color-scrim))]",
  "motion-safe:empty:after:animate-[dot-ring_calc(var(--duration-progress)*3.2)_var(--ease-out)_infinite] motion-safe:has-[.indicator-peek[data-show]]:after:animate-[dot-ring_calc(var(--duration-progress)*1.2)_var(--ease-out)_3]",
  "forced-colors:empty:bg-[Highlight] forced-colors:empty:forced-color-adjust-none");
type Spot = { side: "left" | "right"; height: number };

export function ReaderIndicator({ toggle, slot, open }: {
  toggle: RefObject<HTMLButtonElement | null>; slot: (element: HTMLSpanElement | null) => void; open: () => void;
}) {
  const { t } = useUi();
  const [spot, setSpot] = useState<Spot>({ side: "right", height: 0 });
  const [placed, setPlaced] = useState(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const moved = useRef(false);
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
  return <Pressable ref={toggle} className={dotClass} data-side={spot.side} data-dragging={drag ? "" : undefined} data-half={spot.height > .5 ? "bottom" : "top"} data-placed={placed || undefined}
    style={{
      "--dot-height": `${spot.height * 100}dvh`,
      "--dot-x": drag ? `${drag.x}px` : undefined,
      "--dot-y": drag ? `${drag.y}px` : undefined,
    } as CSSProperties}
    aria-expanded={false} aria-label={t("Show artifact actions")} aria-controls="reader-tools"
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
      if (moved.current) {
        const next: Spot = { side: e.clientX < innerWidth / 2 ? "left" : "right", height: Math.min(1, Math.max(0, e.clientY / innerHeight)) };
        setSpot(next);
        try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* optional */ }
      }
      start.current = null; setDrag(null);
    }}
    onLostPointerCapture={e => { if (start.current?.pointer === e.pointerId) { start.current = null; setDrag(null); } }}
    onClick={e => { if (!e.detail || !moved.current) open(); moved.current = false; }}>
    <span className={slotClass} ref={slot} />
  </Pressable>;
}
