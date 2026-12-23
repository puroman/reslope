import { cn } from "@reslope/ui/cn";
import type { ReactElement, ReactNode } from "react";
import { useUi } from "../runtime";

type CardLink = (props: { className: string; children: ReactNode }) => ReactElement;

/* With a mouse the actions show on hover, on keyboard focus, while their menu is open and when marked to stay.
   Without one only the marked actions show. `hidden!` has to beat the button's own display. */
const quietActions = [
  "[@media(hover:hover)_and_(pointer:fine)]:[&>:not([data-persist],[data-popup-open])]:opacity-0",
  "[&>*]:transition-opacity [&>*]:duration-(--duration-instant) [&>*]:ease-linear",
  "group-hover/card:[&>:not([data-persist],[data-popup-open])]:opacity-100",
  "group-focus-within/card:[&>:not([data-persist],[data-popup-open])]:opacity-100",
  "[@media(hover:none)]:gap-2",
  "[@media(hover:none)]:[&>:not([data-persist],[data-touch],[data-popup-open])]:hidden!",
];

export function Card({ title, href, cover, meta, actions, leading, selected, renderLink }: {
  title: ReactNode;
  href?: string;
  cover: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  selected?: boolean;
  renderLink?: CardLink;
}) {
  const { Link } = useUi();
  const summary = <>
    {/* Keyboard focus rings the cover, at the cover's own radius. `isolate` keeps preview overlays below the card's controls. */}
    <div className={cn(
      "ds-card-cover relative isolate aspect-[16/10] overflow-hidden rounded-xl bg-muted shadow-(--shadow-xs) [&>:is(img,svg)]:size-full [&>:is(img,svg)]:object-cover",
      "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-border after:transition-[border-color] after:duration-(--duration-instant) after:ease-linear",
      "group-focus-visible/summary:outline-2 group-focus-visible/summary:outline-offset-2 group-focus-visible/summary:outline-ring",
      selected ? "after:border-2 after:border-foreground" : "group-hover/card:after:border-input",
    )}>{cover}</div>
    <div className="ds-card-title truncate text-base font-medium sm:text-sm">{title}</div>
  </>;
  /* One shrinkable column: a long caption truncates instead of widening the card past its grid cell. */
  const className = "ds-card-summary group/summary grid grid-cols-[minmax(0,1fr)] gap-2 text-foreground no-underline focus-visible:outline-none";
  return <article className="ds-card group/card relative grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2" data-selected={selected || undefined}>
    {renderLink ? renderLink({ className, children: summary })
      : href != null ? <Link className={className} href={href}>{summary}</Link> : <div className={className}>{summary}</div>}
    {meta != null && <div className="ds-card-meta -mt-1 flex flex-wrap items-center gap-1.5 text-[13px]/[18px] text-muted-foreground sm:text-xs">{meta}</div>}
    {leading != null && <div className="ds-card-leading absolute start-2 top-2 flex gap-1">{leading}</div>}
    {actions != null && <div className={cn("ds-card-actions absolute end-2 top-2 flex gap-1", quietActions)}>{actions}</div>}
  </article>;
}
