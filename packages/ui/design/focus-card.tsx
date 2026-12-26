import { cva } from "class-variance-authority";
import type { ReactNode } from "react";
import { Tile } from "./tile";

/* With large text on a phone a label takes two lines, so that the page is never wider than the screen. */
const focusCardVariants = cva(
  "ds-focus-card grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-center gap-5 text-center wrap-anywhere [&_.ds-button]:max-w-full [&_.ds-button]:whitespace-normal transition-opacity duration-(--duration-slow) ease-out starting:opacity-0",
  {
    variants: {
      size: {
        compact: "w-[min(380px,100%)]",
        wide: "w-[min(440px,100%)]",
      },
    },
  },
);

export function FocusCard({ title, description, glyph, children, context, titleId, size = "compact" }: {
  title: ReactNode;
  titleId?: string;
  context?: ReactNode;
  description?: ReactNode;
  glyph?: ReactNode;
  children?: ReactNode;
  size?: "compact" | "wide";
}) {
  return <section aria-labelledby={titleId}
    className="ds-focus-surface box-border grid min-h-[var(--focus-height,100dvh)] grid-cols-[minmax(0,1fr)] place-items-center bg-background px-4 py-8 text-base text-foreground sm:text-sm">
    <div className={focusCardVariants({ size })} data-size={size}>
      {glyph == null ? <Tile size="lg" /> : <span aria-hidden="true"
        className="box-border grid size-10 place-items-center rounded-[calc(var(--radius)+2px)] border border-border bg-muted text-(--color-text-secondary)">{glyph}</span>}
      <header className="grid gap-2">
        {context != null && <span className="text-[13px]/[18px] font-medium text-muted-foreground sm:text-xs">{context}</span>}
        <h1 className="m-0 text-lg/6.5 font-semibold" id={titleId}>{title}</h1>
        {description != null && <p className="m-0 text-(--color-text-secondary) sm:text-sm/5.5">{description}</p>}
      </header>
      {children}
    </div>
  </section>;
}
