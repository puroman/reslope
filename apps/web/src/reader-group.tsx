import { Pressable } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import { useUi } from "@reslope/ui/runtime";
import { Ellipsis, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { MENU_WIDTH, placeAfter, placeAt, RIM, shapeOf, USUAL, type Box, type Place, type Stage } from "./reader-shape";

const storageKey = "reslope:reader-indicator";
const edges = ["left", "right", "top", "bottom"];

/** Where the reader put the group, also with an earlier version, which knew only the two sides. */
function usePlace() {
  const [place, setPlace] = useState(USUAL);
  useEffect(() => {
    try {
      const { edge, side = edge, along, height = along } = JSON.parse(localStorage.getItem(storageKey) ?? "null") ?? {};
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (edges.includes(side) && Number.isFinite(height)) setPlace({ edge: side, along: Math.min(1, Math.max(0, height)) });
    } catch { /* Device storage is optional. */ }
  }, []);
  return [place, (next: Place) => {
    setPlace(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* optional */ }
  }] as const;
}

/** The size that something takes in the layout, whatever moves it. */
function useSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const measure = () => setSize(was => was.width === node.offsetWidth && was.height === node.offsetHeight ? was : { width: node.offsetWidth, height: node.offsetHeight });
    measure();
    const watching = new ResizeObserver(measure), joining = new MutationObserver(measure);
    watching.observe(node);
    // A button that joins the row counts at once, not with the next frame.
    joining.observe(node, { childList: true, subtree: true });
    return () => { watching.disconnect(); joining.disconnect(); };
  }, []);
  return [size, ref] as const;
}

const PANELS = ".activity-panel, .comment-composer-sheet, .reader-data-panel";
/** Where a panel comes to rest, also while it still moves there: a sheet comes with `translate`, all others stand by it and come with `transform`. */
function boxOf(panel: HTMLElement): Box {
  let { offsetLeft: left, offsetTop: top } = panel;
  const { offsetWidth: width, offsetHeight: height } = panel;
  if (panel.dataset.mode && panel.dataset.mode !== "sheet") {
    const now = panel.getBoundingClientRect(), { e, f } = new DOMMatrix(getComputedStyle(panel).transform);
    left = Math.round(now.left + now.width / 2 - e - width / 2);
    top = Math.round(now.top + now.height / 2 - f - height / 2);
  }
  return { left, top, right: left + width, bottom: top + height };
}

/** The panels and sheets over the artifact, as they stand now. Tells when another one opens. */
function usePanels(root: RefObject<HTMLElement | null>, opened: () => void) {
  const [boxes, setBoxes] = useState<Box[]>([]);
  const tell = useRef(opened);
  useEffect(() => { tell.current = opened; });
  useLayoutEffect(() => {
    const page = root.current?.closest(".fs-viewer");
    if (!page) return;
    let known: HTMLElement[] = [];
    const measure = () => setBoxes(was => { const next = known.map(boxOf); return JSON.stringify(next) === JSON.stringify(was) ? was : next; });
    const sizes = new ResizeObserver(measure), moves = new MutationObserver(measure);
    const look = () => {
      const now = [...page.querySelectorAll<HTMLElement>(PANELS)].filter(panel => !panel.closest("[data-leaving]"));
      if (now.length === known.length && now.every((panel, index) => panel === known[index])) return;
      const more = now.some(panel => !known.includes(panel));
      known = now;
      sizes.disconnect(); moves.disconnect();
      if (now.length) sizes.observe(page);
      for (const panel of now) { sizes.observe(panel); moves.observe(panel, { attributeFilter: ["style", "data-mode", "data-side"] }); }
      measure();
      if (more) tell.current();
    };
    look();
    const comings = new MutationObserver(look);
    comings.observe(page, { childList: true, subtree: true, attributeFilter: ["data-leaving"] });
    return () => { comings.disconnect(); sizes.disconnect(); moves.disconnect(); };
  }, [root]);
  return boxes;
}

const DRAG_FROM = 5;
/** The most that a notice at the bottom of the window takes. */
const NOTICE = { width: 460, height: 160 };
const toggleClass = "reader-toggle group/dot absolute top-0 left-0 z-1 size-(--dot-hit) cursor-grab rounded-full";
/* What others put into the group takes its size. */
const toolsClass = cn("reader-tools [&_button]:h-(--dot-hit) [&_button]:min-h-0 [&_button]:min-w-(--dot-hit) [&_button]:gap-1.5 [&_button]:rounded-full [&_button]:px-(--space-3)",
  "[&_button]:text-foreground! [&_button]:hover:bg-foreground/7 [&_button>svg]:size-(--dot-icon)! [&_button>svg]:text-current!");
/* While a place for a comment is chosen on a phone, the artifact needs the room. */
const awayClass = "max-sm:[:root:has(.comment-selection:not(.comment-history-banner))_&]:invisible";
export const menuClass = "[&_[role=menuitem]]:min-h-11 [&_[role=menuitem]]:gap-3 [&_[role=menuitem]]:rounded-[20px] [&_[role=menuitem]]:px-3 [&_[role=menuitem]]:text-base/6 [&_[role=menuitem]_svg]:size-5";

/** How Versions stands at the group. */
export const popup = { side: "top", align: "end", sideOffset: 8 } as const;

/** Whether Play puts the comments and all of the reader but Back out of use. In the browser it covers them, or they stay as they are. */
export const aloneInPlay: boolean = false;

/** What the desktop app's top panel shows and does in the place of this group (`desktop/reader-group.tsx`). A page in the browser has no use for it. */
export interface InPanel {
  word: "older" | "draft" | "retired" | null;
  /** This person may have comments here. */
  comments: boolean;
  /** Who can open the artifact is for this person to see. */
  shares: boolean;
  /** The menu has more than what the group itself puts there. */
  menus: boolean;
  /** What came out of the panel last and is still open. A dialog that the menu opened has its own way out. */
  open: "share" | "more" | "dialog" | null;
  /** Share is saving and cannot close now. */
  saving: RefObject<boolean>;
  menu: boolean;
  /** The first entry of the menu: the way to the version that counts. False on a page that is closed, which has no menu at all. */
  first?: ReactNode;
  share: (on: boolean) => void;
  more: (on: boolean) => void;
}

export interface ReaderGroupProps {
  stage: Stage;
  toggle: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  /** A panel opened over the artifact. */
  onPanel?: () => void;
  /** What a reader has to know about this version before anything else. */
  word?: string;
  loud?: boolean;
  /** Something that just happened. For a moment it takes the place of the word. */
  news?: string;
  /** The comments put their news into the button. */
  slot: (element: HTMLSpanElement | null) => void;
  back?: ReactNode;
  /** The word again, in a line of the open group, with what the reader can do about it. */
  line?: ReactNode;
  /** The row after the button. Its menu is drawn into `menuBox`, a part of the surface, and gives its contents to `content`, which measures them. */
  tools?: (menuBox: HTMLElement | null, content?: (element: HTMLElement | null) => void, first?: ReactNode) => ReactNode;
  panel?: InPanel;
}

/**
 * All that stands over an artifact: one surface that grows from the button to its row and its menu, and Back in the upper
 * left corner while it is open. The button stays where the reader put it. The surface is drawn behind its parts, so it can
 * change its size without a new layout of them.
 */
export function ReaderGroup({ stage, toggle, onToggle, onPanel, word, loud, news, slot, back, line, tools }: ReaderGroupProps) {
  const { t } = useUi();
  const root = useRef<HTMLDivElement>(null);
  const [place, setPlace] = usePlace();
  const [menuBox, setMenuBox] = useState<HTMLElement | null>(null);
  const [room, setRoom] = useState<Box | null>(null);
  const [button, buttonRef] = useSize(), [words, wordsRef] = useSize(), [row, rowRef] = useSize(), [strip, stripRef] = useSize(), [lines, linesRef] = useSize();
  const panels = usePanels(root, onPanel ?? (() => {}));
  const roomRef = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const measure = () => { const { left, top, right, bottom } = node.getBoundingClientRect(); setRoom({ left, top, right, bottom }); };
    measure();
    const watching = new ResizeObserver(measure);
    watching.observe(node);
    return () => { watching.disconnect(); };
  }, []);

  const text = news || word, open = stage !== "rest", size = button.width;
  const corner = room && open && back ? [{ left: room.left, top: room.top, right: room.left + size, bottom: room.top + size }] : [];
  const shape = room && size ? shapeOf(stage, place, room, [...corner, ...panels], {
    button: size, row, menu: lines.height, words: text ? words.width : 0, line: news || line ? strip : { width: 0, height: 0 } }) : null;

  const start = useRef<{ pointer: number; x: number; y: number; from: { x: number; y: number } } | null>(null);
  const moved = useRef(false);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const at = drag ?? shape;
  function press(event: PointerEvent<HTMLElement>) {
    moved.current = false;
    if (event.button !== 0 || start.current || !shape || (event.target as Element).closest(".reader-menu")) return;
    start.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: shape };
    // The artifact gets no part of a quick drag. The pressed button keeps its click.
    (event.target as Element).setPointerCapture(event.pointerId);
  }
  /** Where the finger has the button now, or null while it may still be a click. */
  function dragged(event: PointerEvent) {
    const { pointer, x, y, from } = start.current ?? {};
    if (pointer !== event.pointerId || !from || !shape || !room) return null;
    const by = { x: event.clientX - x!, y: event.clientY - y! };
    if (!moved.current && Math.hypot(by.x, by.y) < DRAG_FROM) return null;
    moved.current = true;
    const { surface } = shape, within = (value: number, least: number, most: number) => Math.max(least, Math.min(value, most));
    return { x: within(from.x + by.x, room.left - surface.left, room.right - surface.right), y: within(from.y + by.y, room.top - surface.top, room.bottom - surface.bottom) };
  }
  function move(event: PointerEvent) {
    const next = dragged(event);
    if (next) setDrag(next);
  }
  function drop(event: PointerEvent) {
    if (start.current?.pointer !== event.pointerId) return;
    // The last movement may not be drawn yet.
    const last = event.type === "pointerup" ? dragged(event) : null;
    start.current = null;
    if (last && shape && room) setPlace(placeAt(last.x, last.y, shape.surface, open ? RIM : 0, room, size));
    setDrag(null);
  }
  function click(event: MouseEvent) {
    if (!moved.current || !event.detail) return;
    moved.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  /** Hands a press beside every button on to the button or entry that is about to stand there. All of them have their size at once, only the group and its row still move. */
  function pressAhead({ clientX, clientY, target, currentTarget }: MouseEvent) {
    if (!open || !currentTarget.contains(target as Element) || (target as Element).closest("button, a, [role=menuitem]")) return;
    const group = root.current!, tools = group.querySelector(".reader-tools")!, now = group.getBoundingClientRect(), slid = parseFloat(getComputedStyle(tools).translate) || 0;
    const x = clientX + now.left - shape!.x, y = clientY + now.top - shape!.y;
    [...group.querySelectorAll(".reader-tools button, .reader-state :is(a, button), .reader-menu [role=menuitem]")].find(part => {
      const { left, top, right, bottom } = part.getBoundingClientRect(), across = tools.contains(part) ? x + slid : x;
      return across >= left && across < right && y >= top && y < bottom;
    })?.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  }

  // The first place is there at once. Only what changes later moves.
  const [live, setLive] = useState(false);
  const placed = shape !== null;
  useEffect(() => {
    if (!placed) return;
    const frame = requestAnimationFrame(() => setLive(true));
    return () => cancelAnimationFrame(frame);
  }, [placed]);

  // Notices at the bottom of the window stand above the group: those in the middle, and those at the end of a line.
  const left = shape && shape.x + shape.surface.left, right = shape && shape.x + shape.surface.right;
  const upper = shape && shape.y + shape.surface.top + shape.menu, lower = shape && shape.y + shape.surface.bottom;
  useLayoutEffect(() => {
    const style = document.documentElement.style, width = document.documentElement.clientWidth;
    const low = lower !== null && innerHeight - lower < NOTICE.height, room = `${innerHeight - upper!}px`;
    if (low && left! < (width + NOTICE.width) / 2 && right! > (width - NOTICE.width) / 2) style.setProperty("--reader-bottom", room);
    if (low && right! > width - NOTICE.width) style.setProperty("--reader-bottom-end", room);
    return () => { style.removeProperty("--reader-bottom"); style.removeProperty("--reader-bottom-end"); };
  }, [left, right, upper, lower]);

  const { surface } = shape ?? {};
  const wide = Math.max(MENU_WIDTH, row.width + 2 * RIM);
  const name = open ? t("Hide artifact actions") : t("Show artifact actions");
  return <>
    <div ref={roomRef} aria-hidden="true" className="reader-room" />
    {/* The artifact is a page of its own and would keep a press beside the menu to itself. */}
    {stage === "menu" && <div className="fixed inset-0 z-(--layer-popover)" />}
    {back && <div className={cn("reader-back", awayClass)} data-on={open && placed || undefined}>{back}</div>}
    {/* The surface needs a moment to its size, and what it does not cover yet takes no press. This has the size at once. */}
    {open && shape && !drag && <div className="reader-press fixed top-(--top) left-(--left) z-(--layer-popover) h-(--height) w-(--width) touch-none"
      style={{ "--left": `${left}px`, "--top": `${shape.y + shape.surface.top}px`, "--width": `${right! - left!}px`, "--height": `${shape.surface.bottom - shape.surface.top}px` } as CSSProperties}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)} onClick={pressAhead} />}
    <div ref={root} role="group" aria-label={t("Artifact actions")} className={cn("reader-group", awayClass)} data-stage={stage} data-placed={placed || undefined} data-live={live || undefined}
      data-side={shape && !shape.leftwards ? "left" : "right"} data-half={shape && !shape.upwards ? "top" : "bottom"} data-dragging={drag ? "" : undefined}
      style={{ "--x": `${at?.x ?? 0}px`, "--y": `${at?.y ?? 0}px`, "--room": room ? `${room.right - room.left + 2 * RIM}px` : undefined,
        "--row-height": `${row.height + 2 * RIM}px`, "--line-height": `${news || line ? strip.height : 0}px`, "--menu-width": `${wide}px`, "--line-width": `${stage === "menu" ? wide : row.width + 2 * RIM}px`,
        "--edge-left": `${surface?.left ?? 0}px`, "--edge-top": `${surface?.top ?? 0}px`, "--edge-right": `${-(surface?.right ?? 0)}px`, "--edge-bottom": `${-(surface?.bottom ?? 0)}px`,
        "--menu-height": stage === "menu" ? `${shape?.menu}px` : undefined } as CSSProperties}
      onPointerDown={press} onPointerMove={move} onPointerUp={drop} onLostPointerCapture={drop} onClickCapture={click} onClick={pressAhead} onDragStart={event => event.preventDefault()}>
      <Pressable ref={toggle} className={cn(toggleClass, !open && "reader-indicator")} data-placed={placed || undefined} data-dragging={drag ? "" : undefined}
        data-side={shape && !shape.leftwards ? "left" : "right"} data-half={shape && !shape.upwards ? "top" : "bottom"}
        aria-expanded={open} aria-controls="reader-tools" aria-describedby={open ? undefined : "reader-news"} aria-label={word && !open ? `${word}. ${name}` : name}
        onClick={onToggle} onKeyDown={event => {
          const next = !open && room && placeAfter(place, event.key, room);
          if (!next) return;
          event.preventDefault();
          setPlace(next);
        }}>
        {text && <span ref={wordsRef} className={cn("reader-word text-sm/5 font-medium", loud && !news && "text-warning-foreground")}><span className="truncate">{text}</span></span>}
        <span id="reader-news" className={cn("indicator-content pointer-events-none", open ? "hidden" : "contents")} ref={slot} />
        <Ellipsis aria-hidden="true" /><X aria-hidden="true" />
      </Pressable>
      <div ref={rowRef} id="reader-tools" className={toolsClass}><span ref={buttonRef} className="size-(--dot-hit)" aria-hidden="true" />{tools?.(menuBox, linesRef)}</div>
      <div className="reader-surface -z-1">
        {(news || line) && <div ref={stripRef} className="reader-state text-sm/5 font-medium">{news ? <span className="reader-said">{news}</span> : line}</div>}
        <div ref={setMenuBox} className="reader-menu" />
      </div>
      <span className="reader-note sr-only" role="status">{news}</span>
    </div>
  </>;
}
