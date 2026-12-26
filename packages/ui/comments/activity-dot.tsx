import { useEffect, useState } from "react";
import { GitCommitHorizontal, Heart, MessageCircle } from "lucide-react";
import { cn } from "../cn";
import { Avatar } from "../design";
import { opaque, overlaySurface, smallText } from "../design/overlay";
import { useUi } from "../runtime";
import type { Activity } from "./core/activity";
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

const badgeClass = cn("indicator-badge absolute -top-1 right-0 min-w-4 rounded-full border-2 border-background bg-brand px-1 text-center text-zinc-900 tabular-nums",
  microText, "motion-safe:animate-[badge-pop_calc(var(--duration-base)*2)_var(--ease-out)]");
/* The preview opens over or under the button, away from the nearer edge of the screen: on hover or focus, and by itself when something arrives. */
const peekClass = cn("indicator-peek absolute grid w-max max-w-[min(290px,72vw)] gap-2 px-3 py-2 text-left wrap-anywhere whitespace-normal", overlaySurface, opaque, bodyText, "font-medium",
  "invisible scale-94 opacity-0 [transition:opacity_var(--duration-base)_var(--ease-out),scale_var(--duration-base)_var(--ease-out),visibility_0s_linear_var(--duration-base)]",
  "group-data-[half=bottom]/dot:bottom-[calc(100%+var(--space-2))] group-data-[half=bottom]/dot:origin-bottom group-data-[half=top]/dot:top-[calc(100%+var(--space-2))] group-data-[half=top]/dot:origin-top",
  "group-data-[side=left]/dot:left-0 group-data-[side=right]/dot:right-0 max-sm:group-not-data-side/dot:right-0 sm:group-not-data-side/dot:left-1/2 sm:group-not-data-side/dot:-translate-x-1/2",
  "group-hover/dot:visible group-hover/dot:scale-100 group-hover/dot:opacity-100 group-hover/dot:delay-0",
  "group-focus-visible/dot:visible group-focus-visible/dot:scale-100 group-focus-visible/dot:opacity-100 group-focus-visible/dot:delay-0",
  "data-show:visible data-show:scale-100 data-show:opacity-100 data-show:delay-0",
  "group-data-dragging/dot:invisible! group-data-dragging/dot:opacity-0!");
const rowClass = cn("peek-row grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 font-normal",
  "motion-safe:animate-fade-in motion-safe:[animation-fill-mode:both] motion-safe:nth-2:[animation-delay:var(--duration-instant)] motion-safe:nth-3:[animation-delay:var(--duration-fast)]",
  "[&>svg]:mt-0.5 [&>svg]:text-(--color-text-secondary) data-[kind=Likes]:[&>svg]:fill-current data-[kind=Likes]:[&>svg]:text-ring");

/** What the reader's button tells about the comments: how many are open, how much is new, and a preview that shows itself for a moment when something arrives. */
export function ActivityDot({ items, count, total, open, quiet }: { items: Activity<unknown>[]; count: number;
  /** How many things are new, also those that are not loaded, or null when only the server could tell. */
  total: number | null;
  /** The open comments. */
  open: number;
  /** The reader is looking at the news already, so nothing needs announcing. */
  quiet: boolean }) {
  const { t } = useUi();
  const news = items.filter(item => item.fresh);
  const newest = count && news[0] ? `${news[0].id}:${news[0].at}` : "";
  const [shown, setShown] = useState("");
  useEffect(() => {
    if (!newest) return;
    const timer = setTimeout(setShown, quiet ? 0 : PREVIEW, newest);
    return () => clearTimeout(timer);
  }, [newest, quiet]);
  return <>
    {open > 0 && <span className="indicator-open inline-flex items-center gap-1.5 tabular-nums [&>svg]:text-(--color-text-secondary)" role="img" aria-label={t(open === 1 ? "1 open comment" : "{n} open comments", { n: open })}><MessageCircle size={16} />{open}</span>}
    {count > 0 && <>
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
      {total !== null && total > ROWS && <small className={cn("peek-more font-medium text-muted-foreground", smallText)}>{t("+{n} more", { n: total - ROWS })}</small>}
      <small className={cn("peek-hint border-t border-border pt-1.5 font-medium text-muted-foreground", smallText)}>{t("Open to see everything")}</small>
    </span></>}
  </>;
}
