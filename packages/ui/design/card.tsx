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
    cover: "rounded-2xl bg-card",
    /* On a phone the sheets of a pile are too low for the symbol of a drawn cover above its title. */
    low: "max-sm:[&_.artifact-cover>svg]:hidden!",
    grow: "motion-safe:group-hover/card:scale-103",
    title: "mt-3 truncate max-sm:line-clamp-2 max-sm:whitespace-normal",
    /* The title makes room only while the menu is there. */
    room: "group-focus-within/card:pe-8 group-hover/card:pe-8 group-has-data-popup-open/card:pe-8 [@media(hover:none)]:pe-8",
    meta: "col-start-1 row-start-3 mt-0.5",
    actions: "col-start-1 row-start-2 mt-1.5 -me-1.5 -mb-2 self-start max-sm:-me-2.5",
  },
  list: {
    card: cn("grid-cols-[4rem_minmax(0,1fr)_minmax(0,24rem)_2rem] items-center gap-x-3.5 rounded-xl p-2 hover:bg-foreground/4",
      "max-sm:grid-cols-[4.5rem_minmax(0,1fr)_2.75rem] max-sm:gap-x-3 max-sm:pe-0"),
    summary: "col-span-2 grid-cols-subgrid items-center max-sm:col-start-1 max-sm:row-span-2 max-sm:row-start-1 max-sm:grid-rows-subgrid",
    /* A drawn cover has no room for its title here. */
    cover: "rounded-md bg-muted max-sm:row-span-2 [&_.artifact-cover]:items-center [&_.artifact-cover]:justify-center [&_.artifact-cover]:p-0 [&_.artifact-cover>span]:hidden",
    low: "",
    grow: "motion-safe:group-hover/card:scale-106",
    title: "truncate max-sm:self-end",
    room: "",
    meta: "max-sm:col-start-2 max-sm:row-start-2 max-sm:self-start",
    actions: "max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1",
  },
};

/* A page with a pattern keeps it off the letters. */
const caption = "[text-shadow:var(--caption-halo,none)]";

/* A sheet that lies on the page. Only its shadow holds it, it has no line around it.
   Keyboard focus rings the cover, at the cover's own radius. `isolate` keeps preview overlays below the card's controls. */
const sheet = cn(
  "isolate overflow-hidden shadow-(--shadow-md) [&>:is(img,svg)]:size-full [&>:is(img,svg)]:object-cover",
  "group-focus-visible/summary:outline-2 group-focus-visible/summary:outline-offset-2 group-focus-visible/summary:outline-ring",
);

/* Under the pointer the preview comes a little nearer, and a press puts it back. */
const lift = "transition-[scale,box-shadow] duration-(--duration-slow) ease-out motion-safe:group-active/card:scale-100";
const near = "group-hover/card:shadow-(--shadow-lg)";

/* A pile takes the place of one cover. Its sheets are smaller and lie loosely, and open a little under the pointer. */
const pile = "absolute inset-[9%]";
const fan = [
  "translate-x-[5%] rotate-6 transition-[rotate,translate] duration-(--duration-slow) ease-out motion-safe:group-hover/card:translate-x-[8%] motion-safe:group-hover/card:rotate-9",
  "-translate-x-[5%] -rotate-5 transition-[rotate,translate] duration-(--duration-slow) ease-out motion-safe:group-hover/card:-translate-x-[8%] motion-safe:group-hover/card:-rotate-8",
];

export function Card({ title, href, cover, behind, meta, actions, layout = "grid", renderLink }: {
  title: ReactNode;
  href?: string;
  cover: ReactNode;
  /** Makes the card a pile: what lies on the sheets behind the cover, the nearer one first. At most two. */
  behind?: ReactNode[];
  meta?: ReactNode;
  actions?: ReactNode;
  layout?: keyof typeof layouts;
  renderLink?: CardLink;
}) {
  const { Link } = useUi();
  const place = layouts[layout];
  const summary = <>
    {behind ? <div className={cn("relative isolate aspect-[16/10]", lift, place.grow, layout === "list" && "max-sm:row-span-2")}>
      {behind.map((content, index) => <div key={index} aria-hidden="true" className={cn(sheet, place.cover, pile, place.low, fan[index])}>{content}</div>).reverse()}
      <div className={cn("ds-card-cover", sheet, lift, near, place.cover, pile, place.low)}>{cover}</div>
    </div> : <div className={cn("ds-card-cover relative aspect-[16/10]", sheet, lift, near, place.grow, place.cover)}>{cover}</div>}
    <div className={cn("ds-card-title text-base font-medium sm:text-sm", caption, place.title, actions != null && place.room)}
      title={typeof title === "string" ? title : undefined}>{title}</div>
  </>;
  /* The link covers the whole card, so the caption opens it too. */
  const className = cn("ds-card-summary group/summary grid text-foreground no-underline after:absolute after:inset-0 focus-visible:outline-none", place.summary);
  return <article className={cn("ds-card group/card relative grid min-w-0", place.card)}>
    {renderLink ? renderLink({ className, children: summary })
      : href != null ? <Link className={className} href={href}>{summary}</Link> : <div className={className}>{summary}</div>}
    {meta != null && <div className={cn("ds-card-meta flex min-w-0 items-center gap-1.5 text-note text-muted-foreground sm:text-xs", caption, place.meta)}>{meta}</div>}
    {actions != null && <div className={cn("ds-card-actions z-1 justify-self-end", place.actions, quietActions)}>{actions}</div>}
  </article>;
}
