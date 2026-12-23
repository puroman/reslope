import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Check, ChevronDown, Info, Link, MessageCircle } from "lucide-react";
import { NativePopover, Pressable } from "../design";
import { useLocale, useT } from "./locale";
import "./comment-destination.css";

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
    return <Pressable key={id} data-value={id} aria-pressed={selected} disabled={disabled || unavailable}
      onClick={() => { onChange(id); close(); }}>
      <Icon size={16} />
      <span className="comment-destination-label"><span title={label}>{label}</span>{details && <small>{details}</small>}</span>
      {selected && <Check size={14} />}
    </Pressable>;
  }
  return <div className="comment-destination">
    <span id={id + "name"}>{title}</span>
    <span className="comment-destination-help">
      <Pressable aria-label={info}><Info size={14} /></Pressable><span role="tooltip">{info}</span>
    </span>
    <div className="comment-destination-picker">
      <Pressable ref={button} data-trigger data-value={value} disabled={disabled} popoverTarget={id} aria-controls={id}
        aria-expanded={open} aria-labelledby={`${id}name ${id}value`} onClick={toggle}>
        <TriggerIcon size={14} /><span id={id + "value"} title={label}>{label}</span><ChevronDown size={14} />
      </Pressable>
      <NativePopover ref={popover} id={id} className="comment-destination-options" aria-label={title}
        onToggle={event => setOpen(event.newState === "open")} onKeyDown={press}>
        {options.map(option)}
      </NativePopover>
    </div>
  </div>;
}
