import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as PointerPress, type ReactNode } from "react";
import { ChevronDown, ChevronUp, PanelLeft, PanelRight, PictureInPicture2, X, type LucideIcon } from "lucide-react";
import { cn } from "../cn";
import { Button, Menu, MenuRadioGroup, MenuRadioItem, Pressable } from "../design";
import { isLow, usePhone } from "../use-phone";
import { bodyText, cardSurface, sheetPlace } from "./classes";
import {
  dockLimits, dockWidth, floatingBox, parseSide, parseSize, resized, sideAt, swiped, toggled, usualSize, type Edge, type Point, type SheetStep, type Side,
} from "./core/panel";
import { useT } from "./locale";
import "./motion.css";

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

/** Follows one pointer from its press. `ended` learns how far it went, or null when the browser took it away. */
function follow(press: PointerPress<HTMLElement>, moved: (by: Point, x: number) => void, ended: (by: Point | null) => void) {
  const target: HTMLElement = press.currentTarget, { pointerId, clientX, clientY } = press;
  const following = new AbortController();
  const way = (event: PointerEvent) => ({ x: event.clientX - clientX, y: event.clientY - clientY });
  const on = (name: "pointermove" | "pointerup" | "lostpointercapture", run: (event: PointerEvent) => void) =>
    // The document also hears the end when the pressed element is gone.
    document.addEventListener(name, event => { if (event.pointerId === pointerId) run(event); }, { signal: following.signal });
  const end = (by: Point | null) => { following.abort(); ended(by); };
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
const modeClass = {
  /* Until the reader moves it, it hangs from the lower corner and only grows upwards. */
  float: cn(cardSurface, "left-0 h-[var(--panel-height,auto)] rounded-xl animate-[panel-enter_var(--duration-base)_var(--ease-out)]",
    "not-data-put:bottom-2 not-data-put:max-h-[max(200px,calc(100dvh-var(--reader-top)-var(--space-3)))] not-data-put:[translate:var(--panel-left)_0] not-data-put:transition-[max-height]", withBar,
    "data-put:top-(--header-height) data-put:max-h-[var(--panel-max-height,none)] data-put:[translate:var(--panel-left)_calc(max(calc(var(--header-height)+var(--space-1-5)),var(--panel-top))-var(--header-height))]"),
  dock: cn("top-(--reader-top) left-0 transition-[top]", withBar, "bottom-0 border-border bg-card text-foreground animate-[panel-dock_var(--duration-base)_var(--ease-out)]",
    "data-[side=left]:border-r data-[side=left]:[--dock-from:calc(-1*var(--space-6))] data-[side=right]:border-l data-[side=right]:[--dock-from:var(--space-6)] data-[side=right]:[translate:calc(100vw-100%)_0]"),
  /* Fully open it takes everything under the header, whose buttons stay in reach. */
  sheet: cn(cardSurface, sheetPlace, "h-[48%] max-h-(--sheet-most) transition-[height,max-height] [--sheet-most:calc(var(--comment-viewport-height,100dvh)-var(--reader-top))]", withBar,
    "data-[detent=full]:h-(--sheet-most) data-[detent=full]:rounded-none data-[detent=mini]:h-[max(168px,30%)] animate-[panel-rise_var(--duration-slow)_var(--ease-out)]"),
};
const behindClass = "fixed inset-x-0 top-(--reader-top) bottom-0 z-(--layer-header)";
const gripClass = "activity-grip absolute z-3 touch-none focus-visible:bg-ring";
const upright = "inset-y-2 w-2 cursor-ew-resize", inCorner = "bottom-0 size-4";
const gripPlace: Record<Edge, string> = {
  e: cn("e right-0", upright), w: cn("w left-0", upright), s: "s inset-x-4 bottom-0 h-2 cursor-ns-resize",
  sw: cn("sw left-0 cursor-nesw-resize", inCorner), se: cn("se right-0 cursor-nwse-resize", inCorner),
};

/** Holds the discussions: docked to a side or floating on a wide screen, and a sheet at the bottom of a phone. */
export function ActivityPanel({ children, close, visible, thread }: {
  children: ReactNode; close: () => void; visible: boolean;
  /** The discussion open inside, which only happens on a phone. */
  thread: string | null;
}) {
  const t = useT(), phone = usePhone(), room = useRoom();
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
  useLayoutEffect(() => {
    // The reader's page makes room for a docked panel.
    const page = root.current?.closest<HTMLElement>("[data-floating]");
    if (!page || !side || phone || !visible) return;
    page.dataset.dock = side;
    page.style.setProperty("--activity-dock", `${docked}px`);
    return () => { delete page.dataset.dock; page.style.removeProperty("--activity-dock"); };
  }, [side, phone, docked, visible]);

  /** One gesture runs at a time; a second finger or button does not start another. */
  const pulling = useRef(false);
  function pull(press: PointerPress<HTMLElement>, moved: (by: Point, x: number) => void, ended?: (by: Point | null) => void) {
    if (press.button !== 0 || pulling.current) return;
    pulling.current = true;
    follow(press, moved, by => { pulling.current = false; ended?.(by); });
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
  const mode = phone ? "sheet" : side ? "dock" : "float";
  const floats = !phone && !side, full = step === "full";
  return <>
    {phone && full && <div className={cn("activity-scrim bg-(--color-scrim)", behindClass)} onClick={() => setStep("peek")} />}
    {target && <div className={cn("activity-dock-guide pointer-events-none w-95 bg-(--color-accent-subtle) data-[side=left]:right-auto data-[side=right]:left-auto", behindClass)} data-side={target} />}
    <div ref={root} className={cn("activity-panel fixed z-(--layer-overlay) flex w-[var(--panel-width,100%)] flex-col overflow-hidden", bodyText, modeClass[mode])} data-mode={mode} data-side={side} data-detent={step} data-put={floats && put !== null || undefined}
      style={{
        "--panel-width": phone ? undefined : `${side ? docked : box.width}px`,
        "--panel-left": floats ? `${box.left}px` : undefined,
        "--panel-top": floats ? `${box.top}px` : undefined,
        "--panel-height": floats && size.height ? `${box.height}px` : undefined,
        "--panel-max-height": floats && !size.height ? `${box.mostHeight}px` : undefined,
      } as CSSProperties}
      onPointerDown={press => {
        const pressed = press.target as Element;
        if (floats && pressed.closest(".comment-panel-header") && !pressed.closest("button, a, input, select, summary, label")) moveBy(press);
      }}>
      {phone && <Pressable className="activity-grabber grid h-6 w-full flex-none touch-none place-items-center focus-visible:-outline-offset-2" aria-label={t("Adjust sheet height")}
        onPointerDown={press => pull(press, () => {}, by => {
          const next = by ? swiped(step, by.y) : step;
          if (next) setStep(next); else close();
        })}
        // A click without a pointer comes from the keyboard.
        onClick={event => { if (!event.detail) setStep(toggled(step)); }}><span className="h-1 w-10 rounded-full bg-(--color-border-field)" /></Pressable>}
      <div className={cn("activity-tools absolute right-2 z-2 flex items-center", phone ? "top-6 min-h-10" : "top-2")}>
        {phone && <Tool label={t(full ? "Collapse comments" : "Expand comments")} icon={full ? ChevronDown : ChevronUp} onClick={() => setStep(toggled(step))} />}
        {!phone && <Menu align="end" trigger={<Button variant="ghost" size="sm" iconOnly aria-label={t("Panel position")}>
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
      {!phone && side && <div role="separator" tabIndex={0} className={cn(gripClass, gripPlace[side === "left" ? "e" : "w"])}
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
