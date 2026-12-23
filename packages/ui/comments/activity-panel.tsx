import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as PointerPress, type ReactNode } from "react";
import { ArrowLeftRight, ChevronDown, ChevronUp, PanelLeft, PictureInPicture2, X, type LucideIcon } from "lucide-react";
import { Button, Pressable } from "../design";
import { usePhone } from "../use-phone";
import {
  dockLimits, dockWidth, floatingBox, parseSize, resized, sideAt, swiped, toggled, usualSize, type Edge, type Point, type SheetStep, type Side,
} from "./core/panel";
import { useT } from "./locale";
import "./activity-panel.css";

// Browsers hold the size under this name.
const SIZE_KEY = "reslope:activity-size";
const EDGES: Edge[] = ["e", "w", "s", "sw", "se"];
const KEY_STEP = 16;

function storedSize() {
  try { return parseSize(localStorage.getItem(SIZE_KEY)); } catch { return usualSize; }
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

/** Holds the discussions: floating or docked to a side on a wide screen, and a sheet at the bottom of a phone. */
export function ActivityPanel({ children, anchor, close, visible, thread }: {
  children: ReactNode;
  /** The pin of the open discussion, in the window. */
  anchor?: Point | null;
  close: () => void; visible: boolean; thread: string | null;
}) {
  const t = useT(), phone = usePhone(), room = useRoom();
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(storedSize);
  const [side, setSide] = useState<Side | null>(null);
  const [put, setPut] = useState<Point | null>(null);
  const [step, setStep] = useState<SheetStep>("peek");
  /** The side where the panel would dock if it were dropped now. */
  const [target, setTarget] = useState<Side | null>(null);
  const [contents, setContents] = useState(0);
  const [shownThread, setShownThread] = useState(thread);
  if (thread !== shownThread) {
    setShownThread(thread);
    // A discussion opens beside its pin, and high enough to read.
    if (thread) { setPut(null); if (step === "mini") setStep("peek"); }
  }
  useEffect(() => {
    try { localStorage.setItem(SIZE_KEY, JSON.stringify(size)); } catch { /* The panel keeps its size while the page is open. */ }
  }, [size]);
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
      by => { setTarget(null); if (by && near) setSide(near); });
  }
  function resizeAt(edge: Edge, press: PointerPress<HTMLElement>) {
    const from = root.current!.getBoundingClientRect();
    pull(press, by => { const next = resized(edge, from, by, size, roomNow()); setSize(next.size); setPut(next.put); });
  }
  const setDock = (width: number) => setSize(before => ({ ...before, dock: dockWidth(width, roomNow()) }));

  const box = floatingBox({ size, contents, put, pin: thread && anchor ? anchor : null, room });
  const floats = !phone && !side, full = step === "full";
  return <>
    {phone && full && <div className="activity-scrim" onClick={() => setStep("peek")} />}
    {target && <div className="activity-dock-guide" data-side={target} />}
    <div ref={root} className="activity-panel" data-mode={phone ? "sheet" : side ? "dock" : "float"} data-side={side} data-detent={step}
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
      {phone && <Pressable className="activity-grabber" aria-label={t("Adjust sheet height")}
        onPointerDown={press => pull(press, () => {}, by => {
          const next = by ? swiped(step, by.y) : step;
          if (next) setStep(next); else close();
        })}
        // A click without a pointer comes from the keyboard.
        onClick={event => { if (!event.detail) setStep(toggled(step)); }}><span /></Pressable>}
      <div className="activity-tools">
        {phone && <Tool label={t(full ? "Collapse comments" : "Expand comments")} icon={full ? ChevronDown : ChevronUp} onClick={() => setStep(toggled(step))} />}
        {!phone && side && <>
          <Tool label={t("Switch side")} icon={ArrowLeftRight} onClick={() => setSide(side === "left" ? "right" : "left")} />
          <Tool label={t("Float panel")} icon={PictureInPicture2} onClick={() => setSide(null)} />
        </>}
        {floats && <Tool label={t("Dock panel")} icon={PanelLeft} onClick={() => setSide("left")} />}
        <Tool label={t("Close comments")} icon={X} onClick={close} />
      </div>
      {children}
      {!phone && side && <div role="separator" tabIndex={0} className={`activity-grip ${side === "left" ? "e" : "w"}`}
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
      {floats && EDGES.map(edge => <span key={edge} className={`activity-grip ${edge}`} data-handle={edge}
        onPointerDown={press => resizeAt(edge, press)}
        onDoubleClick={() => { setSize({ ...usualSize, dock: size.dock }); setPut(null); }} />)}
    </div>
  </>;
}
