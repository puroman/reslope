import { Inbox, UploadCloud } from "lucide-react";
import { Button, Checkbox, EmptyState, useConfirm, useToast } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import { scrollClass, toolbarClass } from "@reslope/ui/feed/classes";
import { SharingFilters } from "@reslope/ui/feed/filter-fields";
import { PinnedStrip } from "@reslope/ui/feed/pinned-strip";
import { EmptySearchResults } from "@reslope/ui/feed/empty-search-results";
import { DisplayMenu } from "@reslope/ui/feed/view-switch";
import { Pager } from "@reslope/ui/feed/pager";
import { ResultsSkeleton } from "@reslope/ui/feed/results-skeleton";
import { useFeedView } from "@reslope/ui/feed/use-feed-view";
import type { RecentShelf } from "@reslope/ui/feed/use-recent-shelf";
import { FeedResults } from "./feed-results";
import { AppHead, ResultCount } from "./app-shell";
import { useEffect, useRef, useState } from "react";
import { countText } from "@reslope/contracts/i18n";
import { useUi } from "@reslope/ui/runtime";
import { SelectionBar, SelectionToggle } from "@reslope/ui/feed-selection";
import { UploadButton } from "@reslope/ui/upload/feed-upload";
import MoveSharingDialog from "@reslope/ui/sharing/move-dialog";
import BulkSharingDialog from "@reslope/ui/sharing/bulk-dialog";
import ConfirmDialog from "@reslope/ui/confirm-dialog";
import { FeedLink, useFeedItemActions } from "./feed-item-actions";
import { CollectionSharing } from "./collection-sharing";
import { FolderControls } from "./folder-controls";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { useRevalidator, useSearchParams } from "react-router";
import type { translator } from "./i18n";
import type { Presentation } from "./presentation";

const optionClass = "inline-flex cursor-pointer items-center gap-2 text-base whitespace-nowrap sm:text-sm";
const pickClass = "lib-pick relative inline-grid cursor-pointer place-items-center";
/* The box sits on a small plate, so it shows on a dark cover as well as on a light one. */
const cardPick = "-m-2 size-11 before:absolute before:inset-2.5 before:rounded-md before:border before:border-input before:bg-(--glass-strong)";

export function Directory({ listing, t, recent }: { listing: Presentation; recent?: RecentShelf; t: ReturnType<typeof translator> }) {
  const [params, setParams] = useSearchParams();
  const { view, setView } = useFeedView(params.get("view"));
  const { items, total, query, folders } = listing;
  const { request } = useUi();
  const { confirm } = useConfirm();
  const scroller = useRef<HTMLDivElement>(null);
  const { add: showToast } = useToast();
  const revalidator = useRevalidator();
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [dialog, setDialog] = useState<{ kind: "move" | "share" | "delete"; slugs: string[] } | null>(null);
  const itemActions = useFeedItemActions(folders ?? [], Boolean(listing.anonymous));
  const [message, setMessage] = useState("");
  useEffect(() => { if (message) showToast({ title: message, type: "success" }); }, [message, showToast]);
  const folderId = "folder" in query && folders?.some(folder => folder.id === query.folder) ? query.folder : null;
  const visitor = !recent && query.scope === "public" && !listing.viewer && !listing.anonymous;
  const canSelect = Boolean(listing.viewer) && "folder" in query && query.scope !== "public" &&
    (query.scope === "owned" || query.scope === "collab" || query.folder !== "all");
  const selected = items.filter(item => selecting && checked.includes(item.id));
  const slugs = selected.map(item => item.id);
  const allChecked = items.length > 0 && selected.length === items.length;
  function toggleSelection() {
    setChecked([]);
    setMessage("");
    setSelecting(!selecting);
  }
  function afterChange() {
    setDialog(null);
    setChecked([]);
    void revalidator.revalidate();
  }
  async function deleteDocuments() {
    if (dialog?.kind !== "delete") return;
    const failed: string[] = [];
    for (const id of dialog.slugs) {
      const response = await request(`/api/v1/artifacts/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
      if (!response || (!response.ok && response.status !== 404)) failed.push(id);
    }
    if (failed.length) {
      setDialog({ kind: "delete", slugs: failed });
      setChecked(failed);
      void revalidator.revalidate();
      throw new Error(countText(t, failed.length, "Could not delete {n} artifact. Try again.", "Could not delete {n} artifacts. Try again."));
    }
    setMessage(countText(t, dialog.slugs.length, "Deleted {n} artifact", "Deleted {n} artifacts"));
    afterChange();
  }

  function change(name: string, value: string | string[]) {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete(name);
    if (name === "scope") next.delete("tab");
    for (const entry of typeof value === "string" ? [value] : value) {
      if (entry) next.append(name, entry);
    }
    setParams(next);
  }

  const hasTextOrKindFilter = Boolean(query.q.trim()) || query.kind !== "all";
  const hasActiveFilter = hasTextOrKindFilter || query.includeDrafts || query.includeRetired || ("folder" in query && query.folder !== "all");
  const unfiltered = !recent && !hasActiveFilter && !query.tags.length;
  const showPins = unfiltered && query.scope === "feed";
  const isEmptyLibrary = unfiltered && !total && (query.scope === "feed" || query.scope === "owned");
  function clearFilters() {
    const next = new URLSearchParams(params);
    for (const key of ["q", "kind", "folder", "page", "include_drafts", "include_retired"]) next.delete(key);
    setParams(next);
  }

  function selectionBox(item: Presentation["items"][number]) {
    return canSelect && selecting && <label className={cn(pickClass, view === "list" ? "-m-1.5 size-7 pointer-coarse:-m-3.5 pointer-coarse:size-11" : cardPick)}><Checkbox aria-label={t("Select {title}", { title: item.title })} checked={checked.includes(item.id)}
      onChange={event => setChecked(event.target.checked ? [...checked, item.id] : checked.filter(id => id !== item.id))} /></label>;
  }

  function changePage(page: number) {
    const next = new URLSearchParams(params);
    next.set("page", String(page));
    setParams(next);
  }

  const scopeTitle = recent ? t("Recently viewed") : query.scope === "owned" ? t("Yours") : query.scope === "collab" ? t("Shared with you") :
    query.scope === "pinned" ? t("Pinned") : query.scope === "public" ? t("Public") : t("All");
  const activeFolder = folderId ? folders?.find(folder => folder.id === folderId) : undefined;
  const unfiledFolder = "folder" in query && query.folder === "unfiled";
  const kindTitle = query.kind === "single" ? t("Web pages") : query.kind === "folder" ? t("Packages") : query.kind === "document" ? t("Documents") : "";
  const filters = [activeFolder || unfiledFolder, query.tags.length === 1 && !query.q.trim() && !kindTitle, kindTitle && !query.q.trim() && !query.tags.length].filter(Boolean).length;
  const [crumb, heading] = filters > 1 ? [undefined, scopeTitle]
    : activeFolder ? [t("Folders"), activeFolder.name] : unfiledFolder ? [t("Folders"), t("Unfiled")]
    : query.tags.length === 1 && !query.q.trim() && !kindTitle ? [t("Tags"), query.tags[0]!]
    : kindTitle && !query.q.trim() && !query.tags.length ? [t("Format"), kindTitle] : [undefined, scopeTitle];
  const pageSize = query.pageSize ?? DIRECTORY_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [query.page, pageSize]);
  async function clearHistory() {
    if (recent && await confirm({ title: t("Clear your view history? The sites themselves are not affected."), confirmLabel: t("Clear history"), danger: true })) recent.clear();
  }
  const shared = !recent && "folder" in query && query.scope === "owned" && query.folder !== "unfiled";

  return (
    <>
      {(listing.viewer || listing.anonymous) && itemActions.dialogs}
      {dialog?.kind === "move" && <MoveSharingDialog slugs={dialog.slugs} folders={folders ?? []} initialFolderId={folderId}
        onClose={() => setDialog(null)} onSaved={afterChange} />}
      {dialog?.kind === "share" && <BulkSharingDialog slugs={dialog.slugs} onClose={() => setDialog(null)} onSaved={result => {
        const updated = countText(t, result.updated, "Updated sharing settings for {n} site", "Updated sharing settings for {n} sites");
        setMessage(result.unchanged ? [result.updated ? updated : "", t("{n} unchanged", { n: result.unchanged })].filter(Boolean).join(" · ") : updated);
        afterChange();
      }} />}
      {dialog?.kind === "delete" && <ConfirmDialog danger
        title={countText(t, dialog.slugs.length, "Delete {n} artifact?", "Delete {n} artifacts?")}
        body={t("These artifacts will no longer be accessible. Their files are retained temporarily according to the server's retention policy.")}
        confirmLabel={t("Delete artifacts")} onConfirm={deleteDocuments} onClose={() => setDialog(null)} />}
      <AppHead title={heading} crumb={crumb}
        count={<ResultCount data-feed-scope={recent ? "recent" : query.scope} data-result-count={total}>{total}</ResultCount>}
        actions={<>
          {hasActiveFilter && <Button variant="ghost" size="sm" onClick={clearFilters}>{t("Clear filters")}</Button>}
          {shared && "folder" in query && <CollectionSharing key={query.folder} folderId={query.folder === "all" ? null : query.folder} />}
          {activeFolder && !recent && (listing.viewer || listing.anonymous) &&
            <FolderControls key={activeFolder.id} folder={activeFolder} local={Boolean(listing.anonymous)}
              onRenamed={afterChange} onDeleted={() => change("folder", "")} />}
          {canSelect && <SelectionToggle active={selecting} onClick={toggleSelection} />}
          {recent && recent.items.length > 0 && <Button variant="ghost" size="sm" onClick={() => void clearHistory()}>{t("Clear history")}</Button>}
          {!visitor && <UploadButton bar />}
          <DisplayMenu selection={canSelect ? { active: selecting, toggle: toggleSelection } : undefined} view={view} setView={setView} sort={query.sort} setSort={sort => change("sort", sort)}
            pageSize={pageSize} setPageSize={size => change("pageSize", size)} />
        </>} />
      {"sharing" in query && query.scope === "owned" && listing.sharingCounts && <div className={toolbarClass}><SharingFilters counts={listing.sharingCounts}
        value={query.sharing} select={value => change("sharing", value === "all" ? "" : value)} /></div>}
      {!recent && !visitor && !listing.anonymous && (query.scope === "feed" || query.scope === "collab" || query.scope === "public") && <div className={toolbarClass}>
        <label className={optionClass}><Checkbox checked={Boolean(query.includeDrafts)} onChange={event => change("include_drafts", event.target.checked ? "1" : "")} />{t("Include drafts")}</label>
        {!query.q && !query.tags.length && <label className={optionClass}><Checkbox checked={Boolean(query.includeRetired)} onChange={event => change("include_retired", event.target.checked ? "1" : "")} />{t("Include retired")}</label>}
      </div>}
      <div className={scrollClass} ref={scroller}>
        {showPins && listing.pinnedSites && <PinnedStrip items={listing.pinnedSites} SiteLink={FeedLink}
          onUnpin={site => void itemActions.togglePin({ id: site.slug, pinned: true })} />}
        {recent && !recent.ready ? <ResultsSkeleton /> : items.length > 0 ? <FeedResults view={view} items={items} selected={slugs} actions={itemActions}
          tagGroups={listing.tagGroups?.map(({ name }) => name) ?? []} toggleTag={tag => change("tag", query.tags.includes(tag) ? query.tags.filter(t => t !== tag) : [...query.tags, tag])}
          selectionBox={selectionBox} removeRecent={recent?.remove} canPin={Boolean(listing.viewer || listing.anonymous)} /> : query.scope === "owned" && "sharing" in query && query.sharing !== "all" ? <EmptyState icon={<Inbox />} heading="h3"
          title={t("No sites match this sharing filter")} actions={<Button onClick={() => change("sharing", "")}>{t("Show all sharing states")}</Button>} />
        : hasTextOrKindFilter ? <EmptySearchResults query={query.q} onClear={clearFilters} />
        : recent && !recent.items.length ? <EmptyState icon={<Inbox />} heading="h3" title={t("No view history yet")}>{t("Artifacts you open in this browser appear here.")}</EmptyState>
        : isEmptyLibrary ? <EmptyState icon={<UploadCloud />} heading="h3" title={t("Nothing here yet")} actions={<UploadButton />}>
          <p className="m-0 max-sm:hidden">{t("Upload a file, or drop a file or a whole folder anywhere on this page. Web pages, PDF, Word, PowerPoint and archives such as ZIP work.")}</p>
          <p className="m-0 sm:hidden">{t("Upload a web page, PDF, Word, PowerPoint or an archive such as ZIP. To upload a folder, zip it first.")}</p></EmptyState>
        : <EmptyState icon={<Inbox />} heading="h3" title={t("No artifacts found")} />}
        {(query.page > 0 || totalPages > 1) && <Pager page={query.page} pages={totalPages} onPage={changePage} />}
      </div>
      {canSelect && selecting && <SelectionBar count={selected.length} empty={!items.length} allSelected={allChecked}
        canShareSelection={selected.length > 0 && selected.every(item => item.permissions?.canManageSharing)}
        canDeleteSelection={selected.length > 0 && selected.every(item => item.permissions?.canDelete)}
        onToggleAll={() => setChecked(allChecked ? [] : items.map(item => item.id))}
        onShare={() => setDialog({ kind: "share", slugs })} onMove={() => setDialog({ kind: "move", slugs })}
        onDelete={() => setDialog({ kind: "delete", slugs })} onDone={toggleSelection} />}
    </>
  );
}
