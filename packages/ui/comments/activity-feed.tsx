import { GitCommitHorizontal, Heart } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { cn } from "../cn";
import { Avatar, Button, Pressable, touchLink } from "../design";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";
import { activityLines, type Activity, type ActivityLine } from "./core/activity";
import { commentAnchorLabel, repliesOf } from "./presentation";
import { bodyText, microText } from "./classes";
import type { ActivityVersion } from "./use-activity";

/* News carries a dot at the end of its line. */
const rowClass = cn("activity-row group/row relative -mx-2 flex min-h-8 w-[calc(100%+var(--space-4))] items-baseline gap-2.5 rounded-[10px] p-2 text-left", bodyText,
  "data-new:pe-5 data-new:after:absolute data-new:after:top-4 data-new:after:right-2 data-new:after:size-1.5 data-new:after:rounded-full data-new:after:bg-ring data-new:after:content-['']");
/** The icon stands where other rows have a picture. */
const iconClass = "w-8 flex-none self-center sm:w-7";
const noteClass = cn(smallText, "text-(--color-text-secondary)");

/** How long ago, in one short word. */
function age(at: number, now: string) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return now;
  if (minutes < 60) return `${minutes}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}
function When({ at }: { at: number }) {
  const { t, locale } = useUi(), date = new Date(at);
  return <time className={cn("ms-auto whitespace-nowrap tabular-nums", noteClass)} dateTime={date.toISOString()} title={date.toLocaleString(locale)}>{age(at, t("now"))}</time>;
}

function DiscussionLine({ detail, fresh, onChoose }: { detail: CommentThreadDetail; fresh: boolean; onChoose: () => void }) {
  const { t } = useUi();
  const { thread, messages, originalVersion } = detail, first = messages.items[0];
  const notes = [
    originalVersion && t("Version {n}", { n: originalVersion.number }),
    (messages.items.length > 1 || (messages.total ?? 1) > 1) && repliesOf(detail, t),
    thread.resolution.status === "resolved" && t("Resolved"),
  ];
  return <Pressable className={cn(rowClass, "hover:bg-accent")} data-new={fresh || undefined} data-thread-id={thread.id} onClick={onChoose}>
    <Avatar className="activity-avatar self-start" name={first?.authorDisplayName ?? ""} participantId={first?.authorUserId} src={first?.authorAvatarUrl} size="lg" decorative />
    <span className="grid min-w-0 flex-1 gap-0.5 wrap-anywhere">
      <span className="flex items-baseline gap-1.5">
        <b className="font-medium">{first?.authorDisplayName || t("Participant")}</b>
        {thread.anchor.kind !== "document" && <small className={cn("truncate", noteClass)}>{commentAnchorLabel(thread.anchor, thread.context.excerpt, t)}</small>}
        <When at={thread.updatedAt} />
      </span>
      <span>{first?.content.state === "visible" ? first.content.body : t("Deleted message")}</span>
      <small className={cn("empty:hidden", noteClass)}>{notes.filter(Boolean).join(" · ")}</small>
    </span>
  </Pressable>;
}

function LikesLine({ who, others }: ActivityLine<ActivityVersion> & { kind: "Likes" }) {
  const { t } = useUi(), name = who?.name || t("Anonymous");
  return <><Heart size={16} className={cn(iconClass, "text-ring")} /><span>{others === 0 ? t("{name} liked this", { name })
    : t(others === 1 ? "{name} and one other liked this" : "{name} and {n} others liked this", { name, n: others })}</span></>;
}

function VersionsLine({ newest, oldest, before, slug, onCompare }: ActivityLine<ActivityVersion> & { kind: "Versions" } & {
  slug: string; onCompare?: (versions: ReaderVersion[]) => void;
}) {
  const { t, path } = useUi();
  const several = newest !== oldest, from = several ? oldest : before;
  return <>
    <GitCommitHorizontal size={16} className={iconClass} />
    <a className={touchLink} target="_blank" rel="noreferrer" href={path(`/s/${encodeURIComponent(slug)}?${new URLSearchParams({ version: newest.id })}`)}>
      {several ? t("Versions {from}–{to}", { from: oldest.number ?? "?", to: newest.number ?? "?" }) : t("Version {n}", { n: newest.number ?? "?" })}</a>
    {from && onCompare && <Button variant="ghost" size="xs" className="activity-compare group-[:not(:hover,:focus-within)]/row:[@media(hover:hover)]:opacity-0" onClick={() => onCompare([from, newest])}>{t("Compare")}</Button>}
  </>;
}

/** What happened to the artifact: news first, then the rest. */
export function ActivityFeed({ items, slug, onChoose, onCompare }: {
  items: Activity<ActivityVersion>[]; slug: string;
  onChoose: (detail: CommentThreadDetail) => void; onCompare?: (versions: ReaderVersion[]) => void;
}) {
  const { t } = useUi();
  const section = (title: string, fresh: boolean) => {
    const lines = activityLines(items.filter(item => item.fresh === fresh));
    return lines.length > 0 && <section>
      <h3 className={cn("mx-0 mt-3 mb-1 text-muted-foreground", microText)}>{t(title)}</h3>
      {lines.map(line => line.kind === "Comments"
        ? <DiscussionLine key={line.id} detail={line.detail} fresh={fresh} onChoose={() => onChoose(line.detail)} />
        : <div key={line.id} className={rowClass} data-new={fresh || undefined} data-sight={fresh ? line.ids.join(" ") : undefined}>
          {line.kind === "Likes" ? <LikesLine {...line} /> : <VersionsLine {...line} slug={slug} onCompare={onCompare} />}
          <When at={line.at} />
        </div>)}
    </section>;
  };
  const news = section("New", true), earlier = section("Earlier", false);
  return <div className="activity-feed">{news}{earlier}{!news && !earlier && <p className={cn("my-3 text-(--color-text-secondary)", bodyText)}>{t("No activity yet")}</p>}</div>;
}
