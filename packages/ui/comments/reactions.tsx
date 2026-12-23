import {
  Component, lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { SmilePlus } from "lucide-react";
import { COMMENT_EMOJI, type CommentReaction } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Pressable } from "../design";
import { overlaySurface, smallText } from "../design/overlay";
import { besideAvatar, messageTool } from "./classes";
import { useT } from "./locale";

const FullEmojiPicker = lazy(() => import("./full-emoji-picker"));
const reactionClass = cn("inline-flex min-h-8 items-center gap-1 rounded-full border border-border px-2 tabular-nums hover:bg-accent disabled:cursor-default sm:min-h-6",
  "aria-pressed:border-ring aria-pressed:bg-(--color-accent-subtle)");
/* The button stands at the right edge, so its tooltip goes to the left. */
const pickerClass = cn("comment-reaction-picker relative", messageTool,
  "after:pointer-events-none after:invisible after:absolute after:top-1/2 after:right-[calc(100%+6px)] after:z-(--layer-sticky) after:-translate-y-1/2 after:rounded-sm after:bg-(--color-tooltip) after:px-2 after:py-1.5 after:text-xs/4 after:whitespace-nowrap after:text-(--color-on-tooltip) after:opacity-0 after:transition-opacity after:duration-(--duration-fast) after:content-[attr(aria-label)]",
  "not-aria-expanded:hover:after:visible not-aria-expanded:hover:after:opacity-100 not-aria-expanded:focus-visible:after:visible not-aria-expanded:focus-visible:after:opacity-100");
/* It stands outside the workspace. The emoji set is drawn by its library, which takes colors and sizes from these properties. */
const menuClass = cn("comment-emoji-menu fixed top-(--emoji-top) left-(--emoji-left) z-(--layer-popover) max-h-[var(--emoji-max-height,calc(100dvh-16px))] w-74 max-w-[calc(100vw-16px)] overflow-auto p-1", overlaySurface,
  "[--epr-bg-color:transparent] [--epr-category-label-bg-color:var(--popover)] [--epr-search-input-bg-color:var(--background)] [--epr-picker-border-color:transparent]",
  "[--epr-category-icon-active-color:var(--ring)] [--epr-highlight-color:var(--ring)] [--epr-hover-bg-color:var(--accent)] [--epr-emoji-padding:6px] [--epr-emoji-size:24px]");
const emojiClass = "inline-flex size-9.5 items-center justify-center rounded-lg hover:bg-accent focus-visible:-outline-offset-2 aria-pressed:bg-(--color-accent-subtle)";
type Toggle = (emoji: string, reacted: boolean) => void;

export function Reactions({ reactions = [], canReact, busy, onToggle }: {
  reactions?: CommentReaction[]; canReact: boolean; busy: boolean; onToggle: Toggle;
}) {
  const t = useT();
  return reactions.length > 0 && <div className={cn("comment-reactions mt-1.5 flex flex-wrap items-center gap-1.5", besideAvatar, smallText)} role="group" aria-label={t("Reactions")}>
    {reactions.map(({ emoji, count, reacted }) => (
      <Pressable key={emoji} className={reactionClass} disabled={!canReact} aria-disabled={busy} aria-pressed={reacted}
        aria-label={t("{emoji}: {count} reactions", { emoji, count })} onClick={() => { if (!busy) onToggle(emoji, !reacted); }}>
        {emoji} <span>{count}</span>
      </Pressable>
    ))}
  </div>;
}

export function ReactionPicker({ reactions = [], busy, onToggle }: { reactions?: CommentReaction[]; busy: boolean; onToggle: Toggle }) {
  const t = useT(), id = useId(), mine = reactions.filter(item => item.reacted).map(item => item.emoji);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = (returnFocus: boolean) => { setOpen(false); if (returnFocus) trigger.current?.focus(); };
  return <>
    <Pressable ref={trigger} className={pickerClass} aria-label={t("Add reaction")} data-tooltip aria-haspopup="dialog"
      aria-expanded={open} aria-controls={open ? id : undefined} aria-disabled={busy}
      onClick={() => { if (open) close(true); else if (!busy) setOpen(true); }}>
      <SmilePlus size={16} />
    </Pressable>
    {open && createPortal(<EmojiMenu id={id} trigger={trigger} mine={mine} close={close}
      choose={emoji => { if (busy) return; close(true); onToggle(emoji, !mine.includes(emoji)); }} />, document.body)}
  </>;
}

const MARGIN = 8;
/** Keeps the menu next to its button and inside the part of the page an on-screen keyboard leaves visible. */
function useMenuPlace(menu: RefObject<HTMLElement | null>, trigger: RefObject<HTMLElement | null>, close: (returnFocus: boolean) => void) {
  const [place, setPlace] = useState({ left: 0, top: 0, maxHeight: innerHeight });
  const leave = useRef(close);
  useEffect(() => { leave.current = close; });
  useLayoutEffect(() => {
    const box = menu.current, button = trigger.current, visual = window.visualViewport;
    if (!box || !button) return;
    const measure = () => {
      const { left: x = 0, top: y = 0, width = innerWidth, height = innerHeight } =
        visual ? { left: visual.offsetLeft, top: visual.offsetTop, width: visual.width, height: visual.height } : {};
      const from = button.getBoundingClientRect(), size = box.getBoundingClientRect();
      const within = (value: number, start: number, room: number) => Math.max(start + MARGIN, Math.min(value, start + room - MARGIN));
      const next = { left: within(from.left, x, width - size.width), top: within(from.bottom + 6, y, height - size.height), maxHeight: height - 2 * MARGIN };
      setPlace(old => old.left === next.left && old.top === next.top && old.maxHeight === next.maxHeight ? old : next);
    };
    const pressed = (event: PointerEvent) => {
      if (event.target instanceof Node && !box.contains(event.target) && !button.contains(event.target)) leave.current(false);
    };
    // A press inside the artifact never reaches this page; the window only loses focus to the frame.
    const left = () => { if (document.hidden || document.activeElement?.tagName === "IFRAME") leave.current(false); };
    const size = new ResizeObserver(measure);
    const listening = new AbortController(), { signal } = listening;
    measure();
    size.observe(box);
    document.addEventListener("scroll", measure, { capture: true, signal });
    document.addEventListener("pointerdown", pressed, { capture: true, signal });
    window.addEventListener("blur", left, { signal });
    window.addEventListener("resize", measure, { signal });
    for (const type of ["resize", "scroll"]) visual?.addEventListener(type, measure, { signal });
    return () => { size.disconnect(); listening.abort(); };
  }, [menu, trigger]);
  return place;
}

function EmojiMenu({ id, trigger, mine, close, choose }: {
  id: string; trigger: RefObject<HTMLElement | null>; mine: string[]; close: (returnFocus: boolean) => void; choose: (emoji: string) => void;
}) {
  const t = useT();
  const menu = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const place = useMenuPlace(menu, trigger, close);
  useEffect(() => { menu.current?.querySelector("button")?.focus(); }, []);
  const keyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); }
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (full || !step) return;
    event.preventDefault();
    const buttons = [...menu.current!.querySelectorAll("button")];
    const at = buttons.findIndex(button => button === document.activeElement);
    buttons.at((at + step) % buttons.length)?.focus();
  };
  return <div ref={menu} id={id} role="dialog" aria-label={t("Choose a reaction")} className={menuClass} onKeyDown={keyDown}
    style={{ "--emoji-left": `${place.left}px`, "--emoji-top": `${place.top}px`, "--emoji-max-height": `${place.maxHeight}px` } as CSSProperties}>
    <div className="flex gap-0.5 text-lg">
      {COMMENT_EMOJI.map(emoji => <Pressable key={emoji} className={emojiClass} aria-label={emoji} aria-pressed={mine.includes(emoji)} onClick={() => choose(emoji)}>{emoji}</Pressable>)}
      <Pressable className={emojiClass} aria-label={t("More emoji")} aria-expanded={full} onClick={() => setFull(true)}><SmilePlus size={20} /></Pressable>
    </div>
    {full && <LoadFailure message={t("Could not load emoji. Reload the page, or use a shortcut.")}>
      <Suspense fallback={null}><FullEmojiPicker onSelect={choose} /></Suspense>
    </LoadFailure>}
  </div>;
}

/** The full emoji set is a separate download; without it the shortcuts still work. */
class LoadFailure extends Component<{ message: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() { return this.state.failed ? <p role="alert" className="m-0 p-2 text-sm/5">{this.props.message}</p> : this.props.children; }
}
