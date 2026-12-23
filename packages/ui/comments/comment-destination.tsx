import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Check, ChevronDown, Info, Link, MessageCircle } from "lucide-react";
import { cn } from "../cn";
import { NativePopover, Pressable } from "../design";
import { overlaySurface, smallText } from "../design/overlay";
import { bodyText, microText, plainButton } from "./classes";
import { useLocale, useT } from "./locale";

export interface DestinationOption { id: string; label: string; createdAt?: number; disabled?: boolean }

const EDGE = 12, GAP = 6, WIDEST = 320, TALLEST = 280, ROOM = 240;

/** Opens the menu under its button, or above it when there is more room, inside the part of the window that is visible. */
function openMenu(menu: HTMLElement, button: HTMLElement) {
  const { offsetLeft: left, offsetTop: top, width, height } = window.visualViewport ?? { offsetLeft: 0, offsetTop: 0, width: innerWidth, height: innerHeight };
  const { right: edge, top: over, bottom: under } = button.getBoundingClientRect();
  const above = over - top - EDGE - 4, below = top + height - under - EDGE - 4, up = below < ROOM && above > below;
  menu.style.width = `${Math.min(WIDEST, width - 2 * EDGE)}px`;
  menu.style.maxHeight = `${Math.max(40, Math.min(TALLEST, up ? above : below))}px`;
  menu.showPopover();
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(left + EDGE, Math.min(edge - box.width, left + width - box.width - EDGE))}px`;
  menu.style.top = `${Math.max(top + EDGE, up ? over - box.height - GAP : under + GAP)}px`;
  const active = menu.querySelector<HTMLElement>('[aria-pressed="true"]:enabled') ?? menu.querySelector<HTMLElement>(":enabled");
  active?.focus({ preventScroll: true });
  active?.scrollIntoView({ block: "nearest" });
}

interface Props { value: string; options: DestinationOption[]; disabled: boolean; onChange: (value: string) => void }

/** Chooses the discussion a new comment goes to. */
export function CommentDestination({ value, options, disabled, onChange }: Props) {
  const t = useT(), id = useId(), title = t("Comment in");
  const day = new Intl.DateTimeFormat(useLocale(), { year: "numeric", month: "2-digit", day: "2-digit" });
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const TriggerIcon = value === "main" ? MessageCircle : Link;
  const label = options.find(option => option.id === value)?.label;
  const info = t("Each link has its own discussion. From the main discussion, you can send comments to a share link's discussion.");
  useEffect(() => {
    const menu = popover.current;
    if (!open || !menu) return;
    const listeners = new AbortController(), { signal } = listeners;
    // Scroll inside the options is fine. Moving the page would leave the menu behind.
    const moved = ({ target }: Event) => { if (!(target instanceof Node && menu.contains(target))) menu.hidePopover(); };
    window.addEventListener("resize", moved, { signal });
    window.addEventListener("scroll", moved, { signal, capture: true });
    window.visualViewport?.addEventListener("resize", moved, { signal });
    return () => listeners.abort();
  }, [open]);
  function toggle(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    const menu = popover.current!;
    if (menu.matches(":popover-open")) menu.hidePopover();
    else openMenu(menu, event.currentTarget);
  }
  function close() { popover.current?.hidePopover(); button.current?.focus(); }
  function press(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Tab") { close(); return; }
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("button:enabled")], at = rows.findIndex(row => row === document.activeElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined && event.key !== "Escape") return;
    event.preventDefault();
    if (next === undefined) { event.stopPropagation(); close(); }
    else rows.at(next % rows.length)?.focus();
  }
  function option({ id, label, createdAt, disabled: unavailable }: DestinationOption) {
    const Icon = id === "main" ? MessageCircle : Link, selected = id === value;
    const details = [id !== "main" && id.slice(-6), createdAt && day.format(createdAt)].filter(Boolean).join(" · ");
    return <Pressable key={id} className="flex min-h-14 w-full min-w-0 items-center gap-2 rounded-lg p-2 text-left hover:bg-accent disabled:opacity-64 aria-pressed:bg-(--color-accent-subtle)" data-value={id} aria-pressed={selected} disabled={disabled || unavailable}
      onClick={() => { onChange(id); close(); }}>
      <Icon size={16} className="flex-none text-(--color-text-secondary)" />
      <span className={cn("grid min-w-0 flex-1 gap-0.5", bodyText)}><span className="truncate" title={label}>{label}</span>{details && <small className={cn("truncate text-muted-foreground", smallText)}>{details}</small>}</span>
      {selected && <Check size={14} className="flex-none" />}
    </Pressable>;
  }
  return <div className={cn("comment-destination flex items-center gap-2 text-muted-foreground", smallText)}>
    <span id={id + "name"} className="flex-none">{title}</span>
    <span className="group relative inline-flex">
      <Pressable className={cn(plainButton, "p-1")} aria-label={info}><Info size={14} /></Pressable>
      <span role="tooltip" className={cn("absolute -left-13 bottom-[calc(100%+var(--space-2))] z-2 hidden w-62 rounded-lg bg-(--color-tooltip) px-3 py-2 text-(--color-on-tooltip) group-focus-within:block group-hover:block", smallText)}>{info}</span>
    </span>
    <div className={cn("min-w-0 flex-1 text-foreground", bodyText)}>
      <Pressable ref={button} className={cn(plainButton, "flex min-h-8 w-full justify-start gap-2 px-2 sm:min-h-7")} data-trigger data-value={value} disabled={disabled} popoverTarget={id} aria-controls={id}
        aria-expanded={open} aria-labelledby={`${id}name ${id}value`} onClick={toggle}>
        <TriggerIcon size={14} className="flex-none" /><span className="truncate" id={id + "value"} title={label}>{label}</span><ChevronDown size={14} className="ms-auto flex-none" />
      </Pressable>
      <NativePopover ref={popover} id={id} className={cn("comment-destination-options inset-auto m-0 max-h-42 overflow-auto p-1 [&:popover-open]:grid [&:popover-open]:gap-0.5", overlaySurface)} aria-label={title}
        onToggle={event => setOpen(event.newState === "open")} onKeyDown={press}>
        {options.map(option)}
      </NativePopover>
    </div>
  </div>;
}
