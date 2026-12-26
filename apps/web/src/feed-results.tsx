import { useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { Button, Tooltip } from "@reslope/ui/design";
import ArtifactCard from "@reslope/ui/feed/artifact-card";
import { artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import { gridClass, listClass } from "@reslope/ui/feed/classes";
import type { FeedView } from "@reslope/ui/feed/view-switch";
import { useUi } from "@reslope/ui/runtime";
import { FeedLink, type useFeedItemActions } from "./feed-item-actions";
import { useMoves } from "./moves";
import type { Presentation } from "./presentation";

const subscribeNever = () => () => {};

export function FeedResults({ view, items, actions, removeRecent }: {
  view: FeedView; items: Presentation["items"]; actions: ReturnType<typeof useFeedItemActions>; removeRecent?: (slug: string) => void;
}) {
  const { t } = useUi();
  const moveOf = useMoves();
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  const remove = t("Remove from history");
  return <div id="feed-results" className="lib-results" data-ready={ready || undefined}>
    <div className={view === "grid" ? gridClass : listClass}>{items.map(item => {
      const { id: slug, history } = item;
      const unavailable = history?.unavailable;
      return <div key={slug} className="lib-item min-w-0" data-artifact-id={slug} data-slug={slug}>
        <ArtifactCard site={{ ...item, slug, updatedAt: item.updatedAt ?? 0 }} SiteLink={FeedLink} layout={view}
          href={history?.href ?? artifactReferenceHref(slug, item.status)} preview={history?.preview ?? `/api/preview/${encodeURIComponent(slug)}?thumb=1`}
          word={moveOf(slug)?.word} unavailable={unavailable && t(unavailable === "taken_down" ? "Taken down" : "No longer available")}
          actions={unavailable && removeRecent ? <Tooltip label={remove}>
            <Button variant="ghost" size="sm" iconOnly compactTouch data-persist aria-label={remove} onClick={() => removeRecent(slug)}><X aria-hidden="true" /></Button>
          </Tooltip> : actions.render(item)} />
      </div>;
    })}</div>
  </div>;
}
