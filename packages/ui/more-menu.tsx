import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { cn } from "./cn";
import { Button } from "./design/button";
import { Pressable } from "./design/pressable";
import { Tooltip } from "./design/tooltip-primitive";
import { usePhone } from "./use-phone";
import { menuPosition } from "./shell/core/placement";
import "./more-menu.css";

type Props = {
  label: string; children: ReactNode; buttonContent?: ReactNode; buttonClassName?: string;
  iconOnly?: boolean; catalogue?: boolean; disabled?: boolean; lazy?: boolean; onOpenChange?(open: boolean): void;
};
type Position = ReturnType<typeof menuPosition>;
const subscribe = () => () => {};
const host = () => document.body;

function usePopup({ lazy, onOpenChange }: Props) {
  const trigger = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null);
  const [state, set] = useState<"idle" | "open" | "closed">(lazy ? "idle" : "closed");
  const [position, move] = useState<Position>();
  const open = state === "open";
  const place = useCallback(() => {
    if (!trigger.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const size = popup.current?.getBoundingClientRect();
    const view = window.visualViewport;
    const bounds = { top: view?.offsetTop ?? 0, left: view?.offsetLeft ?? 0,
      height: view?.height ?? window.innerHeight, width: view?.width ?? window.innerWidth };
    const next = menuPosition(anchor, size?.width ?? 0, size?.height ?? 0, bounds);
    move(old => old && old.left === next.left && old.top === next.top &&
      old.maxWidth === next.maxWidth && old.maxHeight === next.maxHeight ? old : next);
  }, []);
  const choose = useCallback(() => { set("closed"); trigger.current?.focus(); }, []);
  function toggle() {
    if (!open) place();
    set(value => value === "open" ? "closed" : "open");
  }
  useLayoutEffect(() => { if (open) place(); }, [open, place]);
  useEffect(() => { onOpenChange?.(open); return () => onOpenChange?.(false); }, [onOpenChange, open]);
  useEffect(() => {
    if (!open) return;
    const close = () => set("closed");
    const listeners = new AbortController();
    const { signal } = listeners;
    const anchor = trigger.current?.getBoundingClientRect();
    const observer = new ResizeObserver(place);
    if (popup.current) observer.observe(popup.current);
    window.addEventListener("blur", close, { signal });
    window.addEventListener("resize", place, { signal });
    window.visualViewport?.addEventListener("resize", place, { signal });
    window.visualViewport?.addEventListener("scroll", place, { signal });
    document.addEventListener("keydown", event => { if (event.key === "Escape") choose(); }, { signal });
    document.addEventListener("pointerdown", ({ target }) => {
      if (!trigger.current?.contains(target as Node) && !popup.current?.contains(target as Node)) close();
    }, { signal, capture: true });
    document.addEventListener("scroll", ({ target }) => {
      if (target instanceof Node && popup.current?.contains(target)) return;
      const rect = trigger.current?.getBoundingClientRect();
      if (rect && anchor && rect.left === anchor.left && rect.top === anchor.top) return;
      if (popup.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true });
      close();
    }, { signal, capture: true });
    return () => { observer.disconnect(); listeners.abort(); };
  }, [open, place, choose]);
  return { trigger, popup, open, toggle, choose, position, built: state !== "idle" };
}

export default function MoreMenu(props: Props) {
  const { iconOnly, label, buttonClassName, catalogue, buttonContent, children, disabled } = props;
  const { trigger, popup, open, toggle, choose, position, built } = usePopup(props);
  const id = useId(), phone = usePhone();
  const target = useSyncExternalStore(subscribe, host, () => null);
  const Trigger = catalogue ? Button : Pressable;
  const appearance = catalogue ? { variant: "ghost" as const, size: "sm" as const } : {};
  const className = buttonClassName ?? cn("more-button text-muted-foreground", iconOnly && !catalogue && "inline-grid place-items-center");
  const classes = ["overflow-menu", phone && "is-sheet", catalogue && "catalogue-more"].filter(Boolean).join(" ");
  const style = phone || !position ? undefined : {
    "--menu-left": position.left + "px", "--menu-top": position.top + "px",
    "--menu-max-height": position.maxHeight + "px", "--menu-max-width": position.maxWidth + "px",
  } as CSSProperties;
  return <>
    <Tooltip disabled={open || !iconOnly} label={label}>
      <Trigger {...appearance} className={className} disabled={disabled} ref={trigger} type="button" aria-haspopup="menu"
        aria-expanded={open} aria-controls={id} aria-label={iconOnly ? label : undefined} onClick={toggle}>
        {buttonContent ?? <><MoreHorizontal aria-hidden="true" size={14} />{!iconOnly && <> {label}</>}</>}
      </Trigger>
    </Tooltip>
    {target && phone && open && createPortal(<div aria-hidden="true" className="overflow-menu-scrim" />, target)}
    {target && createPortal(<div id={id} role="menu" ref={popup} hidden={!open || !(phone || position)}
      className={classes} style={style}
      onClick={event => { if ((event.target as HTMLElement).closest('[role="menuitem"]')) choose(); }}>
      {built && children}
    </div>, target)}
  </>;
}
