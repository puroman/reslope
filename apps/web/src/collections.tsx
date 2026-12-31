import { useState } from "react";
import { ChevronRight, Folder, Folders, Plus } from "lucide-react";
import { useRevalidator, useSearchParams } from "react-router";
import { MAX_FOLDER_NAME } from "@reslope/contracts/folders";
import { cn } from "@reslope/ui/cn";
import { Button, EmptyState, useConfirm } from "@reslope/ui/design";
import { canvasClass, errorClass } from "@reslope/ui/feed/classes";
import { FeedList } from "@reslope/ui/feed/feed-list";
import { useFeedView } from "@reslope/ui/feed/use-feed-view";
import { DisplayMenu } from "@reslope/ui/feed/view-switch";
import { useUi } from "@reslope/ui/runtime";
import { AppHead, ResultCount } from "./app-shell";
import { FilterActions, filterIn, FilterItems } from "./filters";
import { FolderControls } from "./folder-controls";
import { CollectionStack, stackOf } from "./feed-results";
import type { Collection, Presentation } from "./presentation";
import type { PinnedCollections } from "./use-pinned-collections";

/** Every collection of this person, also those that are not in the sidebar. */
export function Collections({ folders, items, entries = [], pins, create, open }: {
  folders: Collection[]; items: Presentation["items"]; pins: PinnedCollections; open: (id: string) => void;
  /** The collections in the order of the server, with their pictures. Those that it left out follow. */
  entries?: Presentation["entries"];
  /** Where there are no accounts, collections live in this browser. */
  create?: (name: string) => string | null;
}) {
  const [params, setParams] = useSearchParams(), tags = params.getAll("tag");
  const sent = entries.filter(entry => typeof entry === "object" && "folder" in entry), known = new Set(sent.map(({ folder }) => folder.id));
  const shown = [...sent, ...folders.filter(({ id }) => !known.has(id)).map(folder => stackOf(folder, items))].filter(({ folder }) => tags.every(tag => folder.tags?.includes(tag)));
  const { t, json } = useUi(), { view, setView } = useFeedView("collections");
  const { prompt } = useConfirm();
  const { revalidate } = useRevalidator();
  const [error, setError] = useState("");
  function narrow(tag: string | string[]) {
    const next = new URLSearchParams(params);
    next.delete("tag");
    for (const each of [tag].flat()) if (each) next.append("tag", each);
    setParams(next);
  }
  async function add() {
    const name = (await prompt({ title: t("New collection"), label: t("Collection name"), required: true, maxLength: MAX_FOLDER_NAME, confirmLabel: t("Create") }))?.trim();
    if (!name) return;
    setError("");
    try {
      const id = create ? create(name) : (await json<{ folder: { id: string } }>("/api/v1/me/folders", { method: "POST", body: { name } })).folder.id;
      if (id) open(id);
    } catch (failure) {
      setError(t("Not saved to your account: {error}", { error: failure instanceof Error ? failure.message : t("Failed to load") }));
    }
  }
  const button = <Button size="sm" onClick={() => void add()} aria-label={t("New collection")}><Plus aria-hidden="true" /><span className="max-sm:hidden">{t("New collection")}</span></Button>;
  return <>
    <AppHead title={[t("Collections"), ...tags].join(", ")} menu={tags.length > 0 && <FilterActions filter={filterIn(params)} pins={pins} clear={() => narrow([])} />}
      count={<ResultCount data-feed-scope="collections" data-result-count={shown.length}>{shown.length || null}</ResultCount>}
      actions={<><DisplayMenu view={view} setView={setView}><FilterItems params={params} tags={folders.flatMap(({ tags = [] }) => tags)} change={({ tag = [] }) => narrow(tag)} /></DisplayMenu>{button}</>} />
    <div className={canvasClass} tabIndex={-1}>
      {error && <p className={cn(errorClass, "mx-4")} role="alert">{error}</p>}
      {shown.length ? <FeedList view={view} second={t("Artifacts")}>
        {shown.map(stack => <CollectionStack key={stack.folder.id} {...stack} view={view}
          actions={<FolderControls folder={stack.folder} pins={pins} local={Boolean(create)} onSaved={() => void revalidate()} onDeleted={() => void revalidate()} />} />)}
      </FeedList> : folders.length ? <EmptyState icon={<Folders />} title={t("Nothing found")}>{t("No collection has these tags.")}</EmptyState> : <EmptyState icon={<Folders />} title={t("No collections yet")} actions={<Button onClick={() => void add()}>{t("New collection")}</Button>}>
        {t("Group artifacts here, and pin the groups you open often to the sidebar.")}</EmptyState>}
    </div>
  </>;
}
