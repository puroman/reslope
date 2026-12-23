import { useEffect, useState } from "react";
import { GitCommitHorizontal, Heart, MessageCircle } from "lucide-react";
import { cn } from "../cn";
import { Avatar } from "../design";
import { overlaySurface, smallText } from "../design/overlay";
import { useUi } from "../runtime";
import { newsmakers, type Activity } from "./core/activity";
import { bodyText, headingText, microText } from "./classes";
import "./motion.css";

const PREVIEW = 4200, ROWS = 3;
const verbs = { Comments: "commented", Likes: "liked this", Versions: "published a new version" };
const icons = { Comments: MessageCircle, Likes: Heart, Versions: GitCommitHorizontal };

/** The start of the latest message, unless it was deleted. */
function excerpt(item: Activity<unknown>) {
  const content = item.kind === "Comments" ? item.detail.messages.items.at(-1)?.content : undefined;
  return content?.state === "visible" ? content.body.slice(0, 80) : "";
}

/* The dot answers the pointer: it grows, gives way and lifts. The spring makes it overshoot and settle. */
const faceClass = cn("activity-avatar border-2 border-background shadow-(--shadow-md) outline-2 outline-brand",
  "[transition:scale_var(--duration-spring)_var(--ease-spring),filter_var(--duration-base)_var(--ease-out)] motion-reduce:transition-none",
  "group-hover/dot:scale-122 group-active/dot:scale-82 group-active/dot:duration-(--duration-instant) group-active/dot:ease-(--ease-out)",
  "group-data-dragging/dot:scale-124 group-data-dragging/dot:filter-[drop-shadow(0_8px_16px_var(--color-scrim))]",
  "motion-safe:animate-[dot-arrive_calc(var(--duration-spring)*1.25)_var(--ease-out)]");
const badgeClass = cn("indicator-badge absolute -top-1 -right-1 min-w-4 rounded-full border-2 border-background bg-brand px-1 text-center text-zinc-900 tabular-nums",
  microText, "motion-safe:animate-[badge-pop_calc(var(--duration-base)*2)_var(--ease-out)]");
/* The preview opens away from the nearer edges of the screen: on hover or focus, and by itself when something arrives. */
const peekClass = cn("indicator-peek absolute top-0 grid w-max max-w-[min(290px,72vw)] gap-2 px-3 py-2 text-left", overlaySurface, bodyText, "font-medium",
  "invisible scale-94 opacity-0 [transition:opacity_var(--duration-base)_var(--ease-out),scale_var(--duration-base)_var(--ease-out),visibility_0s_linear_var(--duration-base)]",
  "group-data-[side=left]/dot:left-[calc(100%+var(--space-2))] group-data-[side=left]/dot:origin-left group-data-[side=right]/dot:right-[calc(100%+var(--space-2))] group-data-[side=right]/dot:origin-right",
  "group-data-[half=bottom]/dot:top-auto group-data-[half=bottom]/dot:bottom-0",
  "group-hover/dot:visible group-hover/dot:scale-100 group-hover/dot:opacity-100 group-hover/dot:delay-0",
  "group-focus-visible/dot:visible group-focus-visible/dot:scale-100 group-focus-visible/dot:opacity-100 group-focus-visible/dot:delay-0",
  "data-show:visible data-show:scale-100 data-show:opacity-100 data-show:delay-0",
  "group-data-dragging/dot:invisible! group-data-dragging/dot:opacity-0!");
const rowClass = cn("peek-row grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 font-normal",
  "motion-safe:animate-fade-in motion-safe:[animation-fill-mode:both] motion-safe:nth-2:[animation-delay:var(--duration-instant)] motion-safe:nth-3:[animation-delay:var(--duration-fast)]",
  "[&>svg]:mt-0.5 [&>svg]:text-(--color-text-secondary) data-[kind=Likes]:[&>svg]:fill-current data-[kind=Likes]:[&>svg]:text-ring");

/** The news inside the reader's dot: who, how many, and a preview that shows itself for a moment when something arrives. */
export function ActivityDot({ items, count, quiet }: { items: Activity<unknown>[]; count: number;
  /** The reader is looking at the news already, so nothing needs announcing. */
  quiet: boolean }) {
  const { t } = useUi();
  const news = items.filter(item => item.fresh), [first, second] = newsmakers(news);
  const newest = count && news[0] ? `${news[0].id}:${news[0].at}` : "";
  const [shown, setShown] = useState("");
  useEffect(() => {
    if (!newest) return;
    const timer = setTimeout(setShown, quiet ? 0 : PREVIEW, newest);
    return () => clearTimeout(timer);
  }, [newest, quiet]);
  if (!count) return null;
  return <>
    <Avatar key={newest} className={faceClass} name={first?.name ?? ""} participantId={first?.id} src={first?.avatar} size="xl" decorative />
    {second && <Avatar className="activity-avatar second absolute -bottom-1 -left-1 border-2 border-background shadow-(--shadow-sm)" name={second.name ?? ""} participantId={second.id} src={second.avatar} decorative />}
    <b key={count} className={badgeClass}>{count > 9 ? "9+" : count}</b>
    <span className={peekClass} data-show={(newest && !quiet && newest !== shown) || undefined} role="status">
      {news.slice(0, ROWS).map(item => {
        const Icon = icons[item.kind], text = excerpt(item);
        return <span key={item.id} className={rowClass} data-kind={item.kind}>
          <Avatar className="activity-avatar" name={item.actor?.name ?? ""} participantId={item.actor?.id} src={item.actor?.avatar} size="md" decorative />
          <span className="peek-copy grid min-w-0"><span><b className={headingText}>{item.actor?.name ?? t("Someone")}</b> {t(verbs[item.kind])}</span>{text && <small className={cn(smallText, "truncate text-(--color-text-secondary)")}>{text}</small>}</span>
          <Icon size={14} />
        </span>;
      })}
      {news.length > ROWS && <small className={cn("peek-more font-medium text-muted-foreground", smallText)}>{t("+{n} more", { n: news.length - ROWS })}</small>}
      <small className={cn("peek-hint border-t border-border pt-1.5 font-medium text-muted-foreground", smallText)}>{t("Open to see everything")}</small>
    </span>
  </>;
}
