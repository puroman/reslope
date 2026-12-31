import { useState } from "react";
import { ChevronRight, Folder, Folders, Plus } from "lucide-react";
import { useRevalidator } from "react-router";
import { MAX_FOLDER_NAME } from "@reslope/contracts/folders";
import { cn } from "@reslope/ui/cn";
import { Button, EmptyState, useConfirm } from "@reslope/ui/design";
import { errorClass, scrollClass } from "@reslope/ui/feed/classes";
import { useUi } from "@reslope/ui/runtime";
import { AppHead, ResultCount } from "./app-shell";
import { FolderControls } from "./folder-controls";
import type { Collection } from "./presentation";
import type { PinnedCollections } from "./use-pinned-collections";

/** Every collection of this person, also those that are not in the sidebar. */
export function Collections({ folders, pins, create, open }: {
  folders: Collection[]; pins: PinnedCollections; open: (id: string) => void;
  /** Where there are no accounts, collections live in this browser. */
  create?: (name: string) => string | null;
}) {
  const { t, json, Link } = useUi();
  const { prompt } = useConfirm();
  const { revalidate } = useRevalidator();
  const [error, setError] = useState("");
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
    <AppHead title={t("Collections")} count={<ResultCount data-feed-scope="collections" data-result-count={folders.length}>{folders.length || null}</ResultCount>} actions={button} />
    <div className={cn(scrollClass, "outline-none")} tabIndex={-1}>
      {error && <p className={cn(errorClass, "mx-4")} role="alert">{error}</p>}
      {folders.length ? <ul className="m-0 grid list-none gap-0.5 px-4 pt-1 pb-8 max-sm:px-2">
        {folders.map(folder => <li key={folder.id} data-collection-id={folder.id} className="flex min-w-0 items-center gap-1 rounded-lg pe-1 hover:bg-accent">
          <Link href={"/?" + new URLSearchParams({ folder: folder.id })} title={folder.name}
            className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-foreground no-underline">
            <Folder className="flex-none text-muted-foreground" aria-hidden="true" />
            <bdi className="min-w-0 truncate font-medium">{folder.name}</bdi>
            <span className="ms-auto flex-none text-sm text-(--color-text-secondary)">{folder.count === 1 ? t("1 artifact") : t("{count} artifacts", { count: folder.count ?? 0 })}</span>
            <ChevronRight className="flex-none text-muted-foreground" aria-hidden="true" />
          </Link>
          <FolderControls folder={folder} pins={pins} local={Boolean(create)} onSaved={() => void revalidate()} onDeleted={() => void revalidate()} />
        </li>)}
      </ul> : <EmptyState icon={<Folders />} title={t("No collections yet")} actions={<Button onClick={() => void add()}>{t("New collection")}</Button>}>
        {t("Group artifacts here, and pin the groups you open often to the sidebar.")}</EmptyState>}
    </div>
  </>;
}
