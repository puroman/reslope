import { Clock3, Folder, House, Inbox, Pin, Plus, User2, Users, Globe, type LucideIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { FeedScope } from "@reslope/contracts/directory";
import { cn } from "@reslope/ui/cn";
import { Button, Count, Input, NavButton, NavGroup } from "@reslope/ui/design";
import { brandIcon, errorClass } from "@reslope/ui/feed/classes";
import { DirectoryFilters, FormatFilter } from "@reslope/ui/feed/filter-fields";
import { RailGroup, RAIL_GROUP_LIMIT } from "@reslope/ui/feed/rail-group";
import { useUi } from "@reslope/ui/runtime";
import type { Presentation } from "./presentation";

export type FilterChange = (patch: Record<string, string | string[] | null>) => void;

type ScopeEntry = readonly [scope: FeedScope | "recent", label: string, icon: LucideIcon, count: number | undefined];

function ScopeRows({ entries, current, select }: { entries: readonly ScopeEntry[]; current: (scope: ScopeEntry[0]) => boolean; select: (scope: ScopeEntry[0]) => void }) {
  const { t } = useUi();
  return <NavGroup>
    {entries.map(([scope, label, Icon, count]) => <NavButton key={scope} id={"feed-scope-" + scope} current={current(scope)}
      icon={<Icon className={scope === "pinned" ? cn("fill-current", brandIcon) : undefined} />}
      trailing={Boolean(count) && <Count>{count}</Count>} onClick={() => select(scope)}>{t(label)}</NavButton>)}
  </NavGroup>;
}

export function FeedFilters({ listing, close, change, recent, recentCount, createLocalFolder, search }: {
  createLocalFolder?: (name: string) => string | null; recent: boolean; recentCount: number; listing: Presentation; close: () => void; change: FilterChange;
  search?: ReactNode;
}) {
  const navigate = useNavigate();
  const { t, json } = useUi();
  const { query, scopeCounts, tagCounts, tagGroups, folders, folderCounts } = listing;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const editing = useRef(false);
  const [saving, setSaving] = useState(false);
  if (!("folder" in query)) return null;

  const selectedFolder = query.folder;
  const scopes = [
    ["feed", "All", House, scopeCounts?.all],
    ["pinned", "Pinned", Pin, scopeCounts?.pinned],
    ["owned", "Yours", User2, scopeCounts?.owned],
    ["collab", "Shared with you", Users, scopeCounts?.shared],
    ["recent", "Recently viewed", Clock3, recentCount],
    ["public", "Public", Globe, listing.publicCount],
  ] as const satisfies readonly ScopeEntry[];

  function selectScope(scope: FeedScope | "recent") {
    close();
    if (scope === "public" && !listing.viewer && !listing.anonymous) { void navigate("/explore"); return; }
    change({ scope: scope === "feed" ? null : scope, folder: null });
  }
  function selectFolder(id: string) {
    close();
    change({ folder: id === selectedFolder ? null : id });
  }
  async function createFolder() {
    if (!editing.current) return;
    editing.current = false;
    const name = draft?.trim();
    setDraft(null);
    if (!name) return;
    if (createLocalFolder) { const id = createLocalFolder(name); if (id) selectFolder(id); return; }
    setSaving(true);
    setError("");
    try {
      const result = await json<{ folder: { id: string } }>("/api/v1/me/folders", { method: "POST", body: { name } });
      selectFolder(result.folder.id);
    } catch (failure) {
      setError(t("The change was not saved to your account: {error}", { error: failure instanceof Error ? failure.message : t("Failed to load") }));
    } finally {
      setSaving(false);
    }
  }
  const folderEntries = [{ id: "unfiled", name: t("Unfiled") }, ...(folders ?? [])];
  return <>
    {search}
    <ScopeRows entries={scopes.filter(([scope]) => listing.viewer || listing.anonymous || scope === "feed" || scope === "recent" || scope === "public")}
      current={scope => recent ? scope === "recent" : scope === query.scope && (scope === "pinned" || scope === "public" || selectedFolder === "all")}
      select={selectScope} />
    {(listing.viewer || listing.anonymous || recent) && <FormatFilter counts={listing.kindCounts ?? { single: 0, folder: 0, document: 0 }} kind={query.kind} select={id => {
      close(); change({ kind: query.kind === id ? null : id });
    }} />}
    {!recent && listing.viewer && <DirectoryFilters groups={tagGroups ?? []} counts={tagCounts ?? []} tags={query.tags}
      toggleTag={tag => { close(); change({ tag: query.tags.includes(tag) ? query.tags.filter(value => value !== tag) : [...query.tags, tag] }); }} />}
    {!recent && (listing.viewer || listing.anonymous) && query.scope !== "public" && <RailGroup id="folders" label={t("Folders")} limit={RAIL_GROUP_LIMIT} actions={
      <Button variant="ghost" size="xs" iconOnly compactTouch aria-label={t("New folder")} disabled={saving} onClick={() => {
        if (editing.current) return;
        editing.current = true; setDraft(""); setError("");
      }}><Plus aria-hidden="true" /></Button>
    } items={folderEntries.map(({ id, name }) => {
      const unfiled = id === "unfiled";
      const Icon = unfiled ? Inbox : Folder;
      return { key: id, active: selectedFolder === id, node: <NavButton data-folder-id={id} current={selectedFolder === id} icon={<Icon />}
        trailing={<Count>{(unfiled ? folderCounts?.unfiled : folderCounts?.byId[id]) ?? 0}</Count>} onClick={() => selectFolder(id)}>{name}</NavButton> };
    })} footer={draft !== null && <form className="px-1 py-0.5" onSubmit={event => { event.preventDefault(); void createFolder(); }}>
      <Input autoFocus maxLength={40} placeholder={t("Folder name")} aria-label={t("New folder name")}
        value={draft} onChange={event => setDraft(event.target.value)} onBlur={() => void createFolder()}
        onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); editing.current = false; setDraft(null); } }} />
    </form>} />}
    {error && <p className={errorClass} role="alert">{error}</p>}
  </>;
}

export function ExploreFilters({ signedIn, close }: { signedIn: boolean; close: () => void }) {
  const navigate = useNavigate();
  const entries: readonly ScopeEntry[] = [
    ["feed", "All", House, undefined], ["pinned", "Pinned", Pin, undefined], ["owned", "Yours", User2, undefined],
    ["collab", "Shared with you", Users, undefined], ["recent", "Recently viewed", Clock3, undefined],
  ];
  if (!signedIn) return null;
  return <ScopeRows entries={entries} current={() => false} select={scope => {
    close();
    void navigate(scope === "feed" ? "/" : `/?scope=${scope}`);
  }} />;
}
