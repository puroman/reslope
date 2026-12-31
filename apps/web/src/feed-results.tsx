import { useSyncExternalStore, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button, Tooltip } from "@reslope/ui/design";
import ArtifactCard from "@reslope/ui/feed/artifact-card";
import { artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import { CollectionCard } from "@reslope/ui/feed/collection-card";
import { FeedList } from "@reslope/ui/feed/feed-list";
import type { FeedView } from "@reslope/ui/feed/view-switch";
import { useUi } from "@reslope/ui/runtime";
import { FeedLink, type useFeedItemActions } from "./feed-item-actions";
import { useMoves } from "./moves";
import type { Collection, Presentation } from "./presentation";

const subscribeNever = () => () => {};

type Item = Presentation["items"][number];
const card = (item: Item) => ({ ...item, slug: item.id, updatedAt: item.updatedAt ?? 0 });

/** The artifacts of a collection lie in its stack, which stands where the first of them would. */
function stacked(items: Item[], folders: Collection[]) {
  const seen = new Set<string>();
  return items.flatMap((item): (Item | Collection)[] => {
    const folder = folders.find(({ id }) => id === item.folderId);
    if (!folder) return [item];
    return seen.has(folder.id) ? [] : (seen.add(folder.id), [folder]);
  });
}

/** Collections alone, or with `stacks` among the artifacts. */
export function CollectionStack({ folder, items, view, actions }: { folder: Collection; items: Item[]; view: FeedView; actions?: ReactNode }) {
  return <div className="lib-item min-w-0" data-collection-id={folder.id}>
    <CollectionCard folder={folder} items={items.filter(({ folderId }) => folderId === folder.id).map(card)} layout={view} SiteLink={FeedLink} actions={actions} />
  </div>;
}

export function FeedResults({ view, items, stacks, actions, removeRecent, children }: {
  /** Shows these collections as stacks. */
  stacks?: { folders: Collection[]; actions: (folder: Collection) => ReactNode;
    /** Whether they take their artifacts in, or stand before them as a search finds both. */
    group: boolean };
  /** More cards after these. */
  children?: ReactNode;
  view: FeedView; items: Presentation["items"]; actions: ReturnType<typeof useFeedItemActions>; removeRecent?: (slug: string) => void;
}) {
  const { t } = useUi();
  const moveOf = useMoves();
  const ready = useSyncExternalStore(subscribeNever, () => true, () => false);
  const remove = t("Remove from history");
  return <div id="feed-results" className="lib-results" data-ready={ready || undefined}>
    <FeedList view={view}>{(!stacks ? items : stacks.group ? stacked(items, stacks.folders) : [...stacks.folders, ...items]).map(item => {
      if (!("title" in item)) return <CollectionStack key={item.id} folder={item} items={items} view={view} actions={stacks?.actions(item)} />;
      const { id: slug, history } = item;
      const unavailable = history?.unavailable;
      return <div key={slug} className="lib-item min-w-0" data-artifact-id={slug} data-slug={slug}>
        <ArtifactCard site={card(item)} SiteLink={FeedLink} layout={view}
          href={history?.href ?? artifactReferenceHref(slug, item.status)} preview={history?.preview ?? `/api/preview/${encodeURIComponent(slug)}?thumb=1`}
          word={moveOf(slug)?.word} unavailable={unavailable && t(unavailable === "taken_down" ? "Taken down" : "No longer available")}
          actions={unavailable && removeRecent ? <Tooltip label={remove}>
            <Button variant="ghost" size="sm" iconOnly compactTouch data-persist aria-label={remove} onClick={() => removeRecent(slug)}><X aria-hidden="true" /></Button>
          </Tooltip> : actions.render(item)} />
      </div>;
    })}{children}</FeedList>
  </div>;
}
