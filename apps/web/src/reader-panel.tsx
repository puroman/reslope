import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Button } from "@reslope/ui/design";
import "./reader-data-panel.css";

/** The side panel beside an artifact. Moving to another `place` in it starts at its top, with focus on the heading. */
export function ReaderPanel({ title, place = "", closeLabel, close, className, before, after, footer, children }: {
  title: ReactNode;
  place?: string;
  closeLabel: string;
  close: () => void;
  className?: string;
  before?: ReactNode;
  after?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null), body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (body.current) body.current.scrollTop = 0;
  }, [place]);
  return <aside className={className ? `reader-data-panel ${className}` : "reader-data-panel"} aria-labelledby={id} onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented || (event.target as HTMLElement).closest('[role="dialog"], [role="alertdialog"]')) return;
    event.preventDefault();
    close();
  }}>
    <header>
      {before}
      <h2 id={id} ref={heading} tabIndex={-1}>{title}</h2>
      {after}
      <Button variant="ghost" size="sm" iconOnly aria-label={closeLabel} onClick={close}><X size={20} aria-hidden="true" /></Button>
    </header>
    <div className="reader-data-body" ref={body}>{children}</div>
    {footer && <footer>{footer}</footer>}
  </aside>;
}
