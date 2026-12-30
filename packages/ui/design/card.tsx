import { cn } from "@reslope/ui/cn";
import type { ReactElement, ReactNode } from "react";
import { useUi } from "../runtime";

type CardLink = (props: { className: string; children: ReactNode }) => ReactElement;

/* With a mouse the menu shows on hover, on keyboard focus and while it is open. On touch it always shows. */
const quietActions = [
  "[@media(hover:hover)_and_(pointer:fine)]:[&>:not([data-persist],[data-popup-open])]:opacity-0",
  "[&>*]:transition-opacity [&>*]:duration-(--duration-instant) [&>*]:ease-linear",
  "group-hover/card:[&>:not([data-persist],[data-popup-open])]:opacity-100",
  "group-focus-within/card:[&>:not([data-persist],[data-popup-open])]:opacity-100",
];

const layouts = {
  grid: {
    card: "grid-cols-[minmax(0,1fr)] content-start",
    summary: "col-start-1 row-span-2 row-start-1 grid-rows-subgrid",
    cover: "rounded-xl",
    title: "mt-2.5 truncate max-sm:line-clamp-2 max-sm:whitespace-normal",
    /* The title makes room only while the menu is there. */
    room: "group-focus-within/card:pe-8 group-hover/card:pe-8 group-has-data-popup-open/card:pe-8 [@media(hover:none)]:pe-8",
    meta: "col-start-1 row-start-3 mt-0.5",
    actions: "col-start-1 row-start-2 mt-1.5 -me-1.5 -mb-2 self-start max-sm:-me-2.5",
  },
  list: {
    card: cn("grid-cols-[4rem_minmax(0,1fr)_minmax(0,18.75rem)_2rem] items-center gap-x-3.5 rounded-xl p-2 hover:bg-foreground/4",
      "max-sm:grid-cols-[4.5rem_minmax(0,1fr)_2.75rem] max-sm:gap-x-3 max-sm:pe-0"),
    summary: "col-span-2 grid-cols-subgrid items-center max-sm:col-start-1 max-sm:row-span-2 max-sm:row-start-1 max-sm:grid-rows-subgrid",
    /* A drawn cover has no room for its title here. */
    cover: "rounded-md max-sm:row-span-2 [&_.artifact-cover]:items-center [&_.artifact-cover]:justify-center [&_.artifact-cover]:p-0 [&_.artifact-cover>span]:hidden",
    title: "truncate max-sm:self-end",
    room: "",
    meta: "max-sm:col-start-2 max-sm:row-start-2 max-sm:self-start sm:[&>.lib-word]:ms-auto",
    actions: "max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1",
  },
};

export function Card({ title, href, cover, meta, actions, layout = "grid", renderLink }: {
  title: ReactNode;
  href?: string;
  cover: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  layout?: keyof typeof layouts;
  renderLink?: CardLink;
}) {
  const { Link } = useUi();
  const place = layouts[layout];
  const summary = <>
    {/* Keyboard focus rings the cover, at the cover's own radius. `isolate` keeps preview overlays below the card's controls. */}
    <div className={cn(
      "ds-card-cover relative isolate aspect-[16/10] overflow-hidden bg-muted shadow-(--shadow-xs) [&>:is(img,svg)]:size-full [&>:is(img,svg)]:object-cover",
      "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-border after:transition-[border-color] after:duration-(--duration-instant) after:ease-linear",
      "group-hover/card:after:border-input group-focus-visible/summary:outline-2 group-focus-visible/summary:outline-offset-2 group-focus-visible/summary:outline-ring",
      // A free-standing illustration has its own edges. Restore the usual frame as soon as a capture or sandbox is visible.
      "[&:has([data-cover]):not(:has([data-preview-state=image],[data-preview-state=ready]))]:bg-transparent [&:has([data-cover]):not(:has([data-preview-state=image],[data-preview-state=ready]))]:shadow-none [&:has([data-cover]):not(:has([data-preview-state=image],[data-preview-state=ready]))]:after:border-0",
      place.cover,
    )}>{cover}</div>
    <div className={cn("ds-card-title text-base font-medium sm:text-sm", place.title, actions != null && place.room)}
      title={typeof title === "string" ? title : undefined}>{title}</div>
  </>;
  /* The link covers the whole card, so the caption opens it too. */
  const className = cn("ds-card-summary group/summary grid text-foreground no-underline after:absolute after:inset-0 focus-visible:outline-none", place.summary);
  return <article className={cn("ds-card group/card relative grid min-w-0", place.card)}>
    {renderLink ? renderLink({ className, children: summary })
      : href != null ? <Link className={className} href={href}>{summary}</Link> : <div className={className}>{summary}</div>}
    {meta != null && <div className={cn("ds-card-meta flex min-w-0 items-center gap-1.5 text-[13px]/[18px] text-muted-foreground sm:text-xs", place.meta)}>{meta}</div>}
    {actions != null && <div className={cn("ds-card-actions z-1 justify-self-end", place.actions, quietActions)}>{actions}</div>}
  </article>;
}
