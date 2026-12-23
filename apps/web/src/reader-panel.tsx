import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@reslope/ui/cn";
import { Button } from "@reslope/ui/design";

/* Beside the artifact on a wide screen, a sheet over its lower part on a phone. The sheet stays above the keyboard. */
const panelClass = cn("reader-data-panel fixed inset-[var(--reader-data-top)_0_0_auto] z-(--layer-popover) flex w-(--reader-data-width) flex-col border-s border-input bg-card text-base/6 text-foreground shadow-(--shadow-md) sm:text-sm/5",
  "max-sm:inset-[auto_0_var(--comment-keyboard-inset,0px)] max-sm:h-[min(calc(var(--control-lg)*11),calc(100dvh-var(--reader-data-top)-var(--comment-keyboard-inset,0px)))] max-sm:w-auto max-sm:rounded-t-2xl max-sm:border");
const bodyClass = cn("reader-data-body min-h-0 flex-1 overflow-auto overscroll-contain p-4 [scrollbar-gutter:stable]",
  "[&_h3]:m-0 [&_h3]:mb-2 [&_h3]:text-[length:inherit] [&_h3]:font-medium");

/** Text in the panel that is not a value: a count, a hint, a state. */
export const panelNote = "mt-0 mb-2 text-(--color-text-secondary) wrap-anywhere";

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
  return <aside className={cn(panelClass, className)} aria-labelledby={id} onKeyDown={event => {
    if (event.key !== "Escape" || event.defaultPrevented || (event.target as HTMLElement).closest('[role="dialog"], [role="alertdialog"]')) return;
    event.preventDefault();
    close();
  }}>
    <header className="flex flex-none items-center gap-1 border-b border-border py-2 ps-4 pe-2">
      {before}
      {/* Focused by script on open so that screen readers announce the panel; it is not a control. */}
      <h2 id={id} ref={heading} tabIndex={-1} className="m-0 min-w-0 flex-1 truncate text-[17px]/6 font-semibold outline-none sm:text-base/6">{title}</h2>
      {after}
      <Button variant="ghost" size="sm" iconOnly aria-label={closeLabel} onClick={close}><X size={20} aria-hidden="true" /></Button>
    </header>
    <div className={bodyClass} ref={body}>{children}</div>
    {footer && <footer className="flex flex-none flex-wrap justify-end gap-2 border-t border-border px-4 pt-2 pb-(--reader-data-end)">{footer}</footer>}
  </aside>;
}
