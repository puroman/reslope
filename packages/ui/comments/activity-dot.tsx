import { useEffect, useState } from "react";
import { GitCommitHorizontal, Heart, MessageCircle } from "lucide-react";
import { Avatar } from "../design";
import { useUi } from "../runtime";
import { newsmakers, type Activity } from "./core/activity";
import "./activity-dot.css";

const PREVIEW = 4200, ROWS = 3;
const verbs = { Comments: "commented", Likes: "liked this", Versions: "published a new version" };
const icons = { Comments: MessageCircle, Likes: Heart, Versions: GitCommitHorizontal };

/** The start of the latest message, unless it was deleted. */
function excerpt(item: Activity<unknown>) {
  const content = item.kind === "Comments" ? item.detail.messages.items.at(-1)?.content : undefined;
  return content?.state === "visible" ? content.body.slice(0, 80) : "";
}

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
    <Avatar key={newest} className="activity-avatar" name={first?.name ?? ""} participantId={first?.id} src={first?.avatar} size="xl" decorative />
    {second && <Avatar className="activity-avatar second" name={second.name ?? ""} participantId={second.id} src={second.avatar} decorative />}
    <b key={count} className="indicator-badge">{count > 9 ? "9+" : count}</b>
    <span className="indicator-peek" data-show={(newest && !quiet && newest !== shown) || undefined} role="status">
      {news.slice(0, ROWS).map(item => {
        const Icon = icons[item.kind], text = excerpt(item);
        return <span key={item.id} className="peek-row" data-kind={item.kind}>
          <Avatar className="activity-avatar" name={item.actor?.name ?? ""} participantId={item.actor?.id} src={item.actor?.avatar} size="md" decorative />
          <span className="peek-copy"><span><b>{item.actor?.name ?? t("Someone")}</b> {t(verbs[item.kind])}</span>{text && <small>{text}</small>}</span>
          <Icon size={14} />
        </span>;
      })}
      {news.length > ROWS && <small className="peek-more">{t("+{n} more", { n: news.length - ROWS })}</small>}
      <small className="peek-hint">{t("Open to see everything")}</small>
    </span>
  </>;
}
