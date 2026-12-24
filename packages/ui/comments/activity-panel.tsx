import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as PointerPress, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronDown, ChevronUp, PanelLeft, PanelRight, PictureInPicture2, X, type LucideIcon } from "lucide-react";
import { cn } from "../cn";
import { Button, Menu, MenuRadioGroup, MenuRadioItem, Pressable } from "../design";
import { isLow, useLow, useSheet } from "../use-phone";
import { bodyText, cardSurface, sheetPlace, touchRow } from "./classes";
import {
  dockLimits, dockWidth, floatingBox, parseSide, parseSize, resized, settled, sheetHeights, sideAt, toggled, usualSize, type Edge, type Point, type SheetStep, type Side,
} from "./core/panel";
import { useLeaving } from "./exit";
import { useT } from "./locale";

// Browsers hold the size and the side under these names.
const SIZE_KEY = "reslope:activity-size", SIDE_KEY = "reslope:activity-side";
const EDGES: Edge[] = ["e", "w", "s", "sw", "se"];
const KEY_STEP = 16;

function storedSize() {
  try { return parseSize(localStorage.getItem(SIZE_KEY)); } catch { return usualSize; }
}
function storedSide() {
  let text: string | null = null;
  try { text = localStorage.getItem(SIDE_KEY); } catch { /* The usual side will do. */ }
  return parseSide(text, roomNow());
}

function subscribeRoom(changed: () => void) {
  const targets = [window, window.visualViewport];
  targets.forEach(target => target?.addEventListener("resize", changed));
  return () => targets.forEach(target => target?.removeEventListener("resize", changed));
}
/** The size of the window without the keyboard on screen. The window can change during a gesture, which therefore asks each time. */
const roomNow = () => ({ width: window.innerWidth, height: window.visualViewport?.height ?? window.innerHeight });
function useRoom() {
  const width = useSyncExternalStore(subscribeRoom, () => roomNow().width, () => 1024);
  const height = useSyncExternalStore(subscribeRoom, () => roomNow().height, () => 768);
  return { width, height };
}

/** How far a pointer went, and when. */
type Way = Point & { at: number };
/** Follows one pointer from its press. `ended` learns how far it went, or null when the browser took it away. */
function follow(press: PointerPress<HTMLElement>, moved: (by: Way, x: number) => void, ended: (by: Way | null) => void) {
  const target: HTMLElement = press.currentTarget, { pointerId, clientX, clientY } = press;
  const following = new AbortController();
  const way = (event: PointerEvent) => ({ x: event.clientX - clientX, y: event.clientY - clientY, at: event.timeStamp });
  const on = (name: "pointermove" | "pointerup" | "lostpointercapture", run: (event: PointerEvent) => void) =>
    // The document also hears the end when the pressed element is gone.
    document.addEventListener(name, event => { if (event.pointerId === pointerId) run(event); }, { signal: following.signal });
  const end = (by: Way | null) => { following.abort(); ended(by); };
  on("pointermove", event => moved(way(event), event.clientX));
  on("pointerup", event => end(way(event)));
  on("lostpointercapture", () => end(null));
  target.setPointerCapture(pointerId);
}

function Tool({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
  return <Button variant="ghost" size="sm" iconOnly aria-label={label} onClick={onClick}><Icon /></Button>;
}

/* The panel fills the room under the bar and moves with the same curve when the bar comes and goes. */
const withBar = "duration-(--duration-base) ease-(--ease-out)";
const quickly = "in-data-leaving:duration-(--duration-fast)";
/* It comes and leaves with transitions, so that a change of mind halfway turns it around where it is. */
const modeClass = {
  /* Until the reader moves it, it hangs from the lower corner and only grows upwards. */
  float: cn(cardSurface, "left-0 h-[var(--panel-height,auto)] rounded-xl transition-[opacity,scale] not-data-put:transition-[opacity,scale,max-height]", withBar, quickly,
    "starting:scale-98 starting:opacity-0 in-data-leaving:scale-98 in-data-leaving:opacity-0",
    "not-data-put:bottom-2 not-data-put:max-h-[max(200px,calc(100dvh-var(--reader-top)-var(--space-3)))] not-data-put:[translate:var(--panel-left)_0]",
    "data-put:top-(--header-height) data-put:max-h-[var(--panel-max-height,none)] data-put:[translate:var(--panel-left)_calc(max(calc(var(--header-height)+var(--space-1-5)),var(--panel-top))-var(--header-height))]"),
  dock: cn("top-(--reader-top) left-0 transition-[top,transform]", withBar, "bottom-0 border-border bg-card text-foreground",
    "starting:[transform:translateX(var(--dock-from))] in-data-leaving:[transform:translateX(var(--dock-from))]",
    "data-[side=left]:border-r data-[side=left]:[--dock-from:-100%] data-[side=right]:border-l data-[side=right]:[--dock-from:100%] data-[side=right]:[translate:calc(100vw-100%)_0]"),
  /* Fully open it takes everything under the header, whose buttons stay in reach. Above a keyboard in a low window it needs that room too. */
  sheet: cn(cardSurface, sheetPlace, "ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)] h-[48%] max-h-(--sheet-most) transition-[height,max-height,translate] duration-(--duration-slow) ease-(--ease-out) data-pulled:transition-none [--sheet-most:calc(var(--comment-viewport-height,100dvh)-var(--reader-top))]", quickly,
    "starting:[translate:0_100%] in-data-leaving:[translate:0_100%]",
    "data-[detent=full]:h-(--sheet-most) data-[detent=full]:rounded-none data-[detent=mini]:h-[max(168px,30%)] data-[detent=typing]:h-auto data-[detent=typing]:max-h-(--comment-viewport-height)"),
};
const behindClass = "fixed inset-x-0 top-(--reader-top) bottom-0 z-(--layer-header)";
const gripClass = "activity-grip absolute z-3 touch-none focus-visible:bg-ring";
const upright = "inset-y-2 w-2 cursor-ew-resize", inCorner = "bottom-0 size-4";
const gripPlace: Record<Edge, string> = {
  e: cn("e right-0", upright), w: cn("w left-0", upright), s: "s inset-x-4 bottom-0 h-2 cursor-ns-resize",
  sw: cn("sw left-0 cursor-nesw-resize", inCorner), se: cn("se right-0 cursor-nwse-resize", inCorner),
};

/** Lets a panel at this side of the page have its room, or gives the page its full width back. The result stops waiting for the end. */
function makeRoom(page: HTMLElement, side: Side | null) {
  const stage = page.querySelector<HTMLElement>(".fs-stage-wrap");
  if ((page.dataset.dock ?? null) === side) return;
  if (page.dataset.dock && page.dataset.docking === undefined) {
    page.dataset.docking = "from";
    stage?.getBoundingClientRect(); // The browser has to see it there before it can move on.
  }
  page.dataset.docking = "";
  if (side) page.dataset.dock = side; else { delete page.dataset.dock; page.style.removeProperty("--activity-dock"); }
  let current = true;
  const arrived = () => { if (current) delete page.dataset.docking; }, moves = stage?.getAnimations() ?? [];
  if (moves.length) void Promise.allSettled(moves.map(move => move.finished)).then(arrived); else arrived();
  return () => { current = false; };
}

/** Holds the discussions: docked to a side or floating on a wide screen, and a sheet at the bottom of a phone or a low window. */
export function ActivityPanel({ children, close, thread, typing }: {
  children: ReactNode; close: () => void;
  /** The discussion open inside. */
  thread: string | null;
  /** The reader writes with a keyboard on screen, so the sheet is only as high as what they need for that. */
  typing: boolean;
}) {
  const t = useT(), sheet = useSheet(), low = useLow(), room = useRoom(), leaving = useLeaving();
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(storedSize);
  const [side, setSide] = useState<Side | null>(storedSide);
  const [put, setPut] = useState<Point | null>(null);
  const [step, setStep] = useState<SheetStep>(() => isLow() ? "full" : "peek");
  /** The side where the panel would dock if it were dropped now. */
  const [target, setTarget] = useState<Side | null>(null);
  const [contents, setContents] = useState(0);
  const [shownThread, setShownThread] = useState(thread);
  if (thread !== shownThread) {
    setShownThread(thread);
    // A discussion opens high enough to read.
    if (thread && step === "mini") setStep("peek");
  }
  const [wasLow, setWasLow] = useState(low);
  if (low !== wasLow) {
    setWasLow(low);
    // The phone was turned on its side, where half of the height is too little to read.
    if (low) setStep("full");
  }
  useEffect(() => {
    try { localStorage.setItem(SIZE_KEY, JSON.stringify(size)); } catch { /* The panel keeps its size while the page is open. */ }
  }, [size]);
  /** Moves the panel where the reader wants it, and keeps it there the next time. */
  function moveTo(next: Side | null) {
    setSide(next);
    try { localStorage.setItem(SIDE_KEY, next ?? "float"); } catch { /* The panel stays there while the page is open. */ }
  }
  useLayoutEffect(() => {
    const watching = new ResizeObserver(() => setContents(root.current?.offsetHeight ?? 0));
    watching.observe(root.current!);
    return () => watching.disconnect();
  }, []);

  const docked = dockWidth(size.dock, room), limits = dockLimits(room);
  const taken = sheet || leaving ? null : side;
  const pageAround = () => root.current?.closest<HTMLElement>("[data-floating]");
  useLayoutEffect(() => {
    if (taken) pageAround()?.style.setProperty("--activity-dock", `${docked}px`);
  }, [taken, docked]);
  useLayoutEffect(() => {
    const page = pageAround();
    return page ? makeRoom(page, taken) : undefined;
  }, [taken]);
  useLayoutEffect(() => {
    const page = pageAround();
    return () => { delete page?.dataset.dock; delete page?.dataset.docking; page?.style.removeProperty("--activity-dock"); };
  }, []);

  /** One gesture runs at a time; a second finger or button does not start another. */
  const pulling = useRef(false);
  function pull(press: PointerPress<HTMLElement>, moved: (by: Way, x: number) => void, ended?: (by: Way | null) => void) {
    if (press.button !== 0 || pulling.current) return;
    pulling.current = true;
    follow(press, moved, by => { pulling.current = false; ended?.(by); });
  }
  /** The sheet leaves one of its heights and follows the finger from there, until it settles on the nearest one. */
  function pullSheet(press: PointerPress<HTMLElement>, grip: boolean) {
    const node = root.current!, from = node.offsetHeight, rests = sheetHeights(window.innerHeight, parseFloat(getComputedStyle(node).maxHeight));
    const least = rests[0]!.height, most = rests.at(-1)!.height;
    /** The last moments of the way, which tell the speed. */
    let trail = [{ y: 0, at: press.timeStamp }];
    const recent = (now: number) => trail.filter(({ at }) => now - at < 100);
    pull(press, by => {
      if (node.dataset.mode !== "sheet") return;
      trail = [...recent(by.at), by];
      const height = Math.min(most, from - by.y);
      node.dataset.pulled = "";
      // Its foot stays at the edge of the screen, with the field to write in. Below the lowest height it leaves the screen.
      node.style.height = `${Math.max(least, height)}px`;
      node.style.translate = `0 ${Math.max(0, least - height)}px`;
    }, by => {
      delete node.dataset.pulled;
      node.style.height = node.style.translate = "";
      if (!by) return;
      const way = Math.abs(by.y), [first] = recent(by.at);
      if (way < 8) { if (grip) setStep(toggled(step)); return; }
      const next = way < 24 ? step : settled(rests, from - by.y, first ? (by.y - first.y) / Math.max(1, by.at - first.at) : 0);
      if (next) { setStep(next); return; }
      node.style.height = `${least}px`;
      node.style.translate = "0 100%";
      void Promise.allSettled(node.getAnimations().map(({ finished }) => finished)).then(() => {
        // It is out of sight already, so the way out has to begin before its own place counts again.
        flushSync(close);
        // A change under way may have kept it open.
        node.style.height = node.style.translate = "";
      });
    });
  }
  function moveBy(press: PointerPress<HTMLElement>) {
    const { left, top } = root.current!.getBoundingClientRect();
    let near: Side | null = null;
    pull(press, (by, x) => { setPut({ x: left + by.x, y: top + by.y }); setTarget(near = sideAt(x, roomNow())); },
      by => { setTarget(null); if (by && near) moveTo(near); });
  }
  function resizeAt(edge: Edge, press: PointerPress<HTMLElement>) {
    const from = root.current!.getBoundingClientRect();
    pull(press, by => { const next = resized(edge, from, by, size, roomNow()); setSize(next.size); setPut(next.put); });
  }
  const setDock = (width: number) => setSize(before => ({ ...before, dock: dockWidth(width, roomNow()) }));

  const box = floatingBox({ size, contents, put, room });
  const mode = sheet ? "sheet" : side ? "dock" : "float";
  const floats = !sheet && !side, full = step === "full" && !typing;
  return <>
    {sheet && full && <div className={cn("activity-scrim bg-(--color-scrim) transition-opacity starting:opacity-0 in-data-leaving:opacity-0", withBar, quickly, behindClass)} onClick={() => setStep("peek")} />}
    {target && <div className={cn("activity-dock-guide pointer-events-none w-95 bg-(--color-accent-subtle) data-[side=left]:right-auto data-[side=right]:left-auto", behindClass)} data-side={target} />}
    <div ref={root} className={cn("activity-panel fixed z-(--layer-overlay) flex w-[var(--panel-width,100%)] flex-col overflow-hidden", bodyText, modeClass[mode])} data-mode={mode} data-side={side} data-detent={sheet && typing ? "typing" : step} data-put={floats && put !== null || undefined}
      style={{
        "--panel-width": sheet ? undefined : `${side ? docked : box.width}px`,
        "--panel-left": floats ? `${box.left}px` : undefined,
        "--panel-top": floats ? `${box.top}px` : undefined,
        "--panel-height": floats && size.height ? `${box.height}px` : undefined,
        "--panel-max-height": floats && !size.height ? `${box.mostHeight}px` : undefined,
      } as CSSProperties}
      // The browser starts selecting text with the mouse event that follows the press.
      onMouseDown={press => { if (pulling.current) press.preventDefault(); }}
      onPointerDown={press => {
        const pressed = press.target as Element, grip = pressed.closest(".activity-grabber") !== null;
        if (!grip && (!pressed.closest(".comment-panel-header") || pressed.closest("button, a, input, select, summary, label"))) return;
        if (floats) moveBy(press); else if (sheet && !typing) pullSheet(press, grip);
      }}>
      {sheet && !typing && <Pressable className="activity-grabber grid h-6 w-full flex-none touch-none place-items-center pointer-coarse:before:top-0 pointer-coarse:before:translate-y-0 focus-visible:-outline-offset-2" aria-label={t("Adjust sheet height")}
        // A click without a pointer comes from the keyboard.
        onClick={event => { if (!event.detail) setStep(toggled(step)); }}><span className="h-1 w-10 rounded-full bg-(--color-border-field)" /></Pressable>}
      <div className={cn("activity-tools absolute z-2 flex items-center", touchRow, sheet ? "right-[calc(var(--space-2)+env(safe-area-inset-right))] min-h-10" : "top-2 right-2", sheet && (typing ? "top-0.5" : "top-6.5"))}>
        {sheet && !typing && <Tool label={t(full ? "Collapse comments" : "Expand comments")} icon={full ? ChevronDown : ChevronUp} onClick={() => setStep(toggled(step))} />}
        {!sheet && <Menu align="end" trigger={<Button variant="ghost" size="sm" iconOnly aria-label={t("Panel position")}>
          {side === "left" ? <PanelLeft /> : side ? <PanelRight /> : <PictureInPicture2 />}</Button>}>
          <MenuRadioGroup value={side ?? "float"} onValueChange={next => moveTo(next === "float" ? null : next)}>
            <MenuRadioItem value="right" closeOnClick label={t("Right side")} />
            <MenuRadioItem value="left" closeOnClick label={t("Left side")} />
            <MenuRadioItem value="float" closeOnClick label={t("Floating")} />
          </MenuRadioGroup>
        </Menu>}
        <Tool label={t("Close comments")} icon={X} onClick={close} />
      </div>
      {children}
      {!sheet && side && <div role="separator" tabIndex={0} className={cn(gripClass, gripPlace[side === "left" ? "e" : "w"])}
        aria-orientation="vertical" aria-label={t("Resize sidebar")}
        aria-valuenow={Math.round(docked)} aria-valuemin={limits.least} aria-valuemax={Math.round(limits.most)}
        onPointerDown={press => pull(press, (_, x) => setDock(side === "left" ? x : roomNow().width - x))}
        onDoubleClick={() => setDock(usualSize.dock)}
        onKeyDown={event => {
          const right = event.key === "ArrowRight";
          if (!right && event.key !== "ArrowLeft") return;
          event.preventDefault();
          setDock(docked + (right === (side === "left") ? KEY_STEP : -KEY_STEP));
        }} />}
      {floats && EDGES.map(edge => <span key={edge} className={cn(gripClass, gripPlace[edge])} data-handle={edge}
        onPointerDown={press => resizeAt(edge, press)}
        onDoubleClick={() => { setSize({ ...usualSize, dock: size.dock }); setPut(null); }} />)}
    </div>
  </>;
}
