import { Clock3, Folder, Globe, Hash, House, Pin, Plus, User2, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Count, NavButton, NavGroup, useConfirm } from "@reslope/ui/design";
import { MAX_FOLDER_NAME } from "@reslope/contracts/folders";
import { errorClass } from "@reslope/ui/feed/classes";
import { useUi } from "@reslope/ui/runtime";
import { onlyHere } from "@reslope/ui/sharing/only-here";
import type { Presentation } from "./presentation";

export type FilterChange = (patch: Record<string, string | string[] | null>) => void;

export const SCOPES = [
  ["feed", "All", House],
  ["owned", "Yours", User2],
  ["collab", "Shared with you", Users],
  ["pinned", "Pinned", Pin],
  ["recent", "Recent", Clock3],
  ["public", "Public", Globe],
] as const;

/** What narrows a place down. Old addresses still carry filters that have no control any more. */
export const FILTERS = ["q", "kind", "tag", "sharing", "include_drafts", "include_retired"];
/** Every place in the sidebar starts without the filters of the one before. */
const start = Object.fromEntries([...FILTERS, "scope", "folder"].map(key => [key, null]));

export function FeedFilters({ listing, close, change, recent, createLocalFolder, search, visitor }: {
  createLocalFolder?: (name: string) => string | null; recent: boolean; close: () => void; change: FilterChange;
  search?: ReactNode;
  /** Someone without an account, where publishing needs one. */
  visitor: boolean;
  /** Without a query, no place is the current one. */
  listing: Partial<Pick<Presentation, "query" | "total" | "folders" | "tagCounts">>;
}) {
  const { t, json } = useUi();
  const { prompt } = useConfirm();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const { query, total = 0, folders = [], tagCounts = [] } = listing;
  const folder = query && "folder" in query ? query.folder : "all", picked = query?.tags ?? [];
  const tags = [...new Set([...tagCounts.map(({ tag }) => tag), ...picked])].sort((a, b) => a.localeCompare(b));

  function go(place: Record<string, string>) {
    close();
    change({ ...start, ...place });
  }
  async function newFolder() {
    const name = (await prompt({ title: t("New folder"), label: t("Folder name"), required: true, maxLength: MAX_FOLDER_NAME, confirmLabel: t("Create") }))?.trim();
    if (!name) return;
    setError("");
    try {
      const id = createLocalFolder ? createLocalFolder(name)
        : (await json<{ folder: { id: string } }>("/api/v1/me/folders", { method: "POST", body: { name } })).folder.id;
      if (id) go({ folder: id });
    } catch (failure) {
      setError(t("Not saved to your account: {error}", { error: failure instanceof Error ? failure.message : t("Failed to load") }));
    }
  }
  const entry = (current: boolean) => ({ current, trailing: current && total > 0 && <Count>{total}</Count> });
  return <>
    {search}
    <NavGroup>
      {SCOPES.filter(([scope]) => onlyHere() ? scope !== "collab" && scope !== "public" : !visitor || scope === "public").map(([scope, label, Icon]) =>
        <NavButton key={scope} id={"feed-scope-" + scope} icon={<Icon />} onClick={() => go(scope === "feed" ? {} : { scope })}
          {...entry(scope === (recent ? "recent" : query?.scope) && folder === "all" && !picked.length)}>{t(label)}</NavButton>)}
    </NavGroup>
    {!visitor && <NavGroup heading={t("Folders")} actions={
      <Button variant="ghost" size="sm" iconOnly aria-label={t("New folder")} onClick={() => void newFolder()}><Plus aria-hidden="true" /></Button>
    }>
      {folders.map(({ id, name }) => <NavButton key={id} data-folder-id={id} icon={<Folder />} onClick={() => go({ folder: id })}
        {...entry(folder === id)}>{name}</NavButton>)}
      {error && <p className={errorClass} role="alert">{error}</p>}
    </NavGroup>}
    {tags.length > 0 && <NavGroup id="feed-tags" heading={t("Tags")} folded={!open} onToggleFold={() => setOpen(!open)}>
      {tags.filter(tag => open || picked.includes(tag)).map(tag => <NavButton key={tag} icon={<Hash />} onClick={() => go({ tag, ...(query?.scope === "public" && { scope: "public" }) })}
        {...entry(picked.includes(tag))} title={tag}>{tag}</NavButton>)}
    </NavGroup>}
  </>;
}
