import { GitCommitHorizontal, Heart } from "lucide-react";
import type { ReaderVersion } from "@reslope/contracts/browser";
import type { CommentThreadDetail } from "@reslope/contracts/discussions/contracts";
import { Avatar, Button, Pressable } from "../design";
import { useUi } from "../runtime";
import { activityLines, type Activity, type ActivityFilter, type ActivityLine } from "./core/activity";
import { commentAnchorLabel } from "./presentation";
import type { ActivityVersion } from "./use-activity";
import "./activity-feed.css";

/** How long ago, in one short word. */
function age(at: number, now: string) {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return now;
  if (minutes < 60) return `${minutes}m`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
}
function When({ at }: { at: number }) {
  const { t, locale } = useUi(), date = new Date(at);
  return <time dateTime={date.toISOString()} title={date.toLocaleString(locale)}>{age(at, t("now"))}</time>;
}

function DiscussionLine({ detail, pin, fresh, onChoose }: { detail: CommentThreadDetail; pin: number; fresh: boolean; onChoose: () => void }) {
  const { t } = useUi();
  const { thread, messages, originalVersion } = detail, first = messages.items[0], replies = (messages.total ?? messages.items.length) - 1;
  const notes = [
    originalVersion && t("Version {n}", { n: originalVersion.number }),
    replies > 0 && t(replies === 1 ? "1 reply" : "{n} replies", { n: replies }),
    thread.resolution.status === "resolved" && t("Resolved"),
  ];
  return <Pressable className="activity-row" data-new={fresh || undefined} data-thread-id={thread.id} onClick={onChoose}>
    <Avatar className="activity-avatar" name={first?.authorDisplayName ?? ""} participantId={first?.authorUserId} src={first?.authorAvatarUrl} size="lg" decorative />
    <span className="activity-copy">
      <span className="activity-line">
        <b>{first?.authorDisplayName || t("Participant")}</b>
        {thread.anchor.kind !== "document" && <small>#{pin} {commentAnchorLabel(thread.anchor, thread.context.excerpt, t)}</small>}
        <When at={thread.updatedAt} />
      </span>
      <span>{first?.content.state === "visible" ? first.content.body : t("Deleted message")}</span>
      <small>{notes.filter(Boolean).join(" · ")}</small>
    </span>
  </Pressable>;
}

function LikesLine({ who, others }: ActivityLine<ActivityVersion> & { kind: "Likes" }) {
  const { t } = useUi(), name = who?.name || t("Anonymous");
  return <><Heart size={16} /><span>{others === 0 ? t("{name} liked this", { name })
    : t(others === 1 ? "{name} and one other liked this" : "{name} and {n} others liked this", { name, n: others })}</span></>;
}

function VersionsLine({ newest, oldest, before, slug, onCompare }: ActivityLine<ActivityVersion> & { kind: "Versions" } & {
  slug: string; onCompare?: (versions: ReaderVersion[]) => void;
}) {
  const { t, path } = useUi();
  const several = newest !== oldest, from = several ? oldest : before;
  return <>
    <GitCommitHorizontal size={16} />
    <a target="_blank" rel="noreferrer" href={path(`/s/${encodeURIComponent(slug)}?${new URLSearchParams({ version: newest.id })}`)}>
      {several ? t("Versions {from}–{to}", { from: oldest.number ?? "?", to: newest.number ?? "?" }) : t("Version {n}", { n: newest.number ?? "?" })}</a>
    {from && onCompare && <Button variant="ghost" size="xs" className="activity-compare" onClick={() => onCompare([from, newest])}>{t("Compare")}</Button>}
  </>;
}

/** What happened to the artifact: news first, then the rest. */
export function ActivityFeed({ items, filter, slug, onChoose, onCompare }: {
  items: Activity<ActivityVersion>[]; filter: ActivityFilter; slug: string;
  onChoose: (detail: CommentThreadDetail) => void; onCompare?: (versions: ReaderVersion[]) => void;
}) {
  const { t } = useUi();
  const section = (title: string, fresh: boolean) => {
    const lines = activityLines(items.filter(item => item.fresh === fresh), filter);
    return lines.length > 0 && <section>
      <h3>{t(title)}</h3>
      {lines.map(line => line.kind === "Comments"
        ? <DiscussionLine key={line.id} detail={line.detail} pin={line.pin} fresh={fresh} onChoose={() => onChoose(line.detail)} />
        : <div key={line.id} className="activity-row" data-new={fresh || undefined} data-sight={fresh ? line.ids.join(" ") : undefined}>
          {line.kind === "Likes" ? <LikesLine {...line} /> : <VersionsLine {...line} slug={slug} onCompare={onCompare} />}
          <When at={line.at} />
        </div>)}
    </section>;
  };
  const news = section("New", true), earlier = section("Earlier", false);
  return <div className="activity-feed">{news}{earlier}{!news && !earlier && <p>{t("No activity yet")}</p>}</div>;
}
