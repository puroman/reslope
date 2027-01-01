import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { discussions } from "@reslope/ui/comments/reader-actions";
import { cn } from "@reslope/ui/cn";
import { overlaySurface, Pressable } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import type { ReaderBarProps } from "../reader-bar";
import { menuClass as inPage } from "../reader-group";
import { LikeItem } from "../reader-like";
import { tell } from "./reader-panel";

export type { InPanel, MenuPlace, ReaderBarProps } from "../reader-bar";

/* The menu comes out of the panel: in the panel's colour at the top, at its full width at once, and it only grows downwards. */
const surfaceClass = cn("w-full overflow-hidden rounded-b-3xl text-popover-foreground shadow-lg outline-0 [interpolate-size:allow-keywords]",
  "bg-(--glass-strong) bg-linear-to-b from-(--reader-tab,var(--card)) to-transparent to-[34px] [backdrop-filter:var(--blur)] forced-colors:border",
  "[transition:height_calc(220ms*var(--motion-scale))_var(--ease-out)_calc(70ms*var(--motion-scale))] motion-reduce:transition-none",
  "data-starting-style:h-0 data-ending-style:h-0 data-ending-style:[transition-delay:0s] data-ending-style:duration-(--duration-fast)",
  "[&>div]:max-h-[calc(100dvh-var(--space-2))] [&>div]:overflow-y-auto [&>div]:overscroll-contain");

/** Every question and form over the page. */
const dialogs = ".ds-dialog[data-open], dialog[open]";

/** Tells the app that its panel goes. */
function Full() {
  useEffect(() => {
    tell({ comments: null, share: false, more: false, word: null, open: null, tab: null, home: 0, full: true });
    return () => tell(null);
  }, []);
  return null;
}

/** Takes the place of `../reader-bar.tsx`. */
export const ReaderBar = (props: ReaderBarProps) => props.full ? <Full /> : <Panel {...props} />;

/** The app's panel has the buttons. This says how the reader stands, does what the panel asks for, and draws what opens. */
function Panel({ title, toggle, sidebar, news, back, menu: draw, first, comments: may, onFull, panel }: ReaderBarProps) {
  const { t } = useUi();
  const { comments, like } = useSyncExternalStore(discussions.subscribe, discussions.get);
  const [x, setX] = useState(0);
  const [menuBox, setMenuBox] = useState<HTMLElement | null>(null);
  const parked = useRef<HTMLDivElement>(null);
  const { word, open, menu, saving, share, more } = panel;
  /** Whatever opened it: the menu, the page or a press in the artifact. */
  const [asks, setAsks] = useState(false);
  useEffect(() => {
    const look = () => setAsks(document.querySelector(dialogs) !== null), changes = new MutationObserver(look);
    changes.observe(document.body, { childList: true, subtree: true, attributeFilter: ["data-open", "open"] });
    look();
    return () => changes.disconnect();
  }, []);
  const shown = open ?? (asks ? "dialog" : comments?.shown ? "comments" : null);
  const [home, setHome] = useState(0);

  const say = () => {
    const { left, width } = menuBox?.getBoundingClientRect() ?? {};
    // A menu that closes is still drawn for a moment.
    const closing = menu ? null : menuBox?.querySelector("[role=menu][data-ending-style]");
    const ends = Math.max(0, ...closing?.getAnimations().map(({ effect, currentTime }) => Number(effect!.getComputedTiming().endTime) - Number(currentTime)) ?? []);
    // The animation can finish a frame before React removes the menu. A resize in
    // that frame must not announce a new menu without the closing deadline.
    const gone = ends ? Math.round(Date.now() + ends) : closing && window.reslopeReader?.tab?.gone;
    const drawn = menu || Boolean(menuBox?.querySelector("[role=menu]"));
    tell({ title: title.slice(0, 200), comments: !may || comments === null ? null : { open: comments?.open ?? null, unread: comments?.unread ?? 0, ready: Boolean(comments) },
      share: panel.shares, more: panel.menus || Boolean(first ?? like), word, open: shown, tab: drawn && left !== undefined ? { left, width: width!, ...gone && { gone } } : null, home });
  };
  useEffect(say);
  const resized = useEffectEvent(say);
  useEffect(() => {
    const listen = () => resized();
    window.addEventListener("resize", listen);
    return () => { window.removeEventListener("resize", listen); tell(null); };
  }, []);
  useEffect(() => {
    if (!menuBox) return;
    const listen = () => resized(), changes = new MutationObserver(listen);
    changes.observe(menuBox, { childList: true, subtree: true });
    menuBox.addEventListener("transitionrun", listen);
    return () => { changes.disconnect(); menuBox.removeEventListener("transitionrun", listen); };
  }, [menuBox]);

  // The keyboard goes back from a menu that it closed. After a press, on the page or on the panel, it is where the press was.
  const pressed = useRef(false), wasMenu = useRef(false);
  useEffect(() => {
    const closed = wasMenu.current && !menu;
    wasMenu.current = menu;
    if (!closed || shown || pressed.current) return;
    const frame = requestAnimationFrame(() => { if (!document.querySelector(dialogs)) toggle.current?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(frame);
  }, [menu, shown, toggle]);
  useEffect(() => {
    const listen = ({ type }: Event) => { pressed.current = type === "pointerdown"; };
    for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, listen, true);
    return () => { for (const type of ["pointerdown", "keydown"]) window.removeEventListener(type, listen, true); };
  }, []);

  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => { if (saving.current) event.preventDefault(); };
    const back = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !event.shiftKey || event.defaultPrevented || shown || event.target !== document.body) return;
      event.preventDefault();
      setHome(value => value + 1);
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("keydown", back);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("keydown", back);
    };
  }, [saving, shown]);

  useEffect(() => {
    if (shown !== "comments") return;
    const frame = requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLElement>(".comment-panel");
      if (!panel || panel.contains(document.activeElement)) return;
      panel.querySelector<HTMLElement>(".comment-panel-content, .comment-thread")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  const act = useEffectEvent(({ detail }: CustomEvent<{ act: "back" | "comments" | "share" | "more" | "full"; on: boolean; x: number }>) => {
    const { act, on, x } = detail;
    if (act === "back") { parked.current!.querySelector<HTMLElement>("[data-viewer-return]")?.click(); return; }
    // What was typed into a dialog is not lost by a press on the panel. Share keeps nothing back, but it finishes what it saves.
    if (open === "share" ? saving.current : open === "dialog" || !open && document.querySelector(dialogs)) return;
    if (act === "full") { onFull(); return; }
    if (Number.isFinite(x)) setX(x);
    if (on === (shown === act) || act === "comments" && !comments) return;
    pressed.current = true;
    if (act === "share") share(on);
    else if (act === "more") more(on);
    else {
      share(false);
      if (!on || !comments!.shown) comments!.press();
      else more(false);
    }
  });
  useEffect(() => {
    const listen = (event: Event) => act(event as Parameters<typeof act>[0]);
    window.addEventListener("reslope:reader-act", listen);
    return () => window.removeEventListener("reslope:reader-act", listen);
  }, []);

  return <>
    {sidebar}
    {/* What the panel shows is not drawn here, but its way back and its menu are the reader's. */}
    <div ref={parked} hidden>{back}{draw({ box: menuBox, className: menuClass, first: (first ?? like) && <>{first}{like && <LikeItem {...like} />}</> })}</div>
    {/* The keyboard comes back to this place, and the app takes it on to the panel. */}
    <Pressable ref={toggle} tabIndex={-1} aria-label={t("Artifact actions")} aria-expanded={false} onClick={() => more(true)}
      onFocus={({ currentTarget, relatedTarget }) => {
        currentTarget.blur();
        // What closed late does not take the keyboard from a dialog that is open by now.
        if (document.querySelector(dialogs)) (relatedTarget as HTMLElement | null)?.focus({ preventScroll: true });
        else setHome(home => home + 1);
      }}
      className="pointer-events-none fixed top-0 left-(--x) h-0 w-px opacity-0" style={{ "--x": `${x}px` } as CSSProperties} />
    {/* The artifact is a page of its own and would keep a press beside the menu to itself. */}
    {menu && <div className="fixed inset-0 z-(--layer-popover)" />}
    <div ref={setMenuBox} className="reader-panel-menu fixed top-0 left-[clamp(--spacing(0),var(--x),calc(100vw_-_--spacing(68.5)))] z-(--layer-popover) w-68.5 max-w-full" style={{ "--x": `${x}px` } as CSSProperties} />
    <div role="status" className={news ? cn("fixed top-3 left-1/2 z-(--layer-popover) -translate-x-1/2 px-4 py-2 text-sm/5 font-medium", overlaySurface) : "sr-only"}>{news}</div>
  </>;
}

const menuClass = cn(inPage, surfaceClass);
/** How Versions stands at the panel. */
export const popup = { side: "bottom", align: "start", sideOffset: 8 } as const;
