import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { Clock3, Folder, Search, Shapes } from "lucide-react";
import { useLocation, useNavigate, useRevalidator, useRouteLoaderData, useSearchParams } from "react-router";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { Banner, Button, ButtonLink, EmptyState, MenuItem, useConfirm } from "@reslope/ui/design";
import { canvasClass } from "@reslope/ui/feed/classes";
import { Pager } from "@reslope/ui/feed/pager";
import { ResultsSkeleton } from "@reslope/ui/feed/results-skeleton";
import { useFeedView } from "@reslope/ui/feed/use-feed-view";
import type { RecentShelf } from "@reslope/ui/feed/use-recent-shelf";
import { DisplayMenu } from "@reslope/ui/feed/view-switch";
import { useUi } from "@reslope/ui/runtime";
import { UploadButton } from "@reslope/ui/upload/feed-upload";
import { AppHead, ResultCount } from "./app-shell";
import { useFeedItemActions } from "./feed-item-actions";
import { FeedResults } from "./feed-results";
import { FilterActions, filterIn, FilterItems, FILTERS, SCOPES } from "./filters";
import { FolderControls, PlaceMenu } from "./folder-controls";
import type { translator } from "./i18n";
import { hasTemplates, isVisitor, type Collection, type HomePage, type Presentation } from "./presentation";
import { TemplateCard, useFoundTemplates } from "./templates";
import { useFreshLibrary } from "./use-fresh-library";
import { usePinnedCollections } from "./use-pinned-collections";

/** How far each entry of the history was scrolled, and each address when it was last open, for the ways back to them. */
const scrolled = new Map<string, number>();
/** The keyboard was at the results, as after a search. The next ones, which are built anew, take it over. */
let hadKeyboard = false;

/** Each collection and each part of the library keeps its own layout. */
const viewPlace = (params: URLSearchParams, recent: boolean) => recent ? "recent" : params.get("folder") ?? (params.get("scope") || "feed");

export function Directory({ listing, t, recent }: { listing: Presentation; recent?: RecentShelf; t: ReturnType<typeof translator> }) {
  const { path } = useUi();
  const [params, setParams] = useSearchParams();
  const { view, setView: keepView } = useFeedView(viewPlace(params, Boolean(recent)), params.get("view"));
  /** A choice here replaces the one in the address, or a reload would bring that back. */
  function setView(next: typeof view) {
    keepView(next);
    if (params.has("view")) setParams(shown => { shown.delete("view"); return shown; }, { replace: true, preventScrollReset: true });
  }
  const { confirm } = useConfirm();
  const { revalidate } = useRevalidator();
  const navigate = useNavigate();
  const { key, pathname, search, state } = useLocation();
  const home = useRouteLoaderData<HomePage>("home"), missed = home?.missed;
  const templates = hasTemplates(home, listing);
  const scroller = useRef<HTMLDivElement>(null);
  useFreshLibrary(scroller, !missed && !recent && !isVisitor(listing));
  const address = pathname + search, back = Boolean(state?.back);
  const itemActions = useFeedItemActions(listing, templates);
  const { items, entries, total, query, folders, viewer } = listing;
  const pinnedCollections = usePinnedCollections(listing);
  const place = recent ? "recent" : query.scope;
  const folderId = "folder" in query ? query.folder : "all";
  const folder = folders?.find(({ id }) => id === folderId);
  const q = query.q.trim();
  /** Filters without a control of their own: only an old address turns them on, so the title names them. */
  const hidden = [(query.kind !== "all" || ("sharing" in query && query.sharing !== "all")) && t("filtered"),
    query.includeDrafts && t("with drafts"), query.includeRetired && t("with retired")].filter(Boolean);
  const filtered = Boolean(q || query.tags.length || hidden.length || folderId === "unfiled");
  const pageSize = query.pageSize ?? DIRECTORY_PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  useLayoutEffect(() => {
    // Then the list on the screen stays, under another entry.
    if (missed) return;
    // Back in the reader is a link, so it makes an entry of its own.
    const top = scrolled.get(key) ?? (back ? scrolled.get(address) : 0) ?? 0;
    scroller.current?.scrollTo({ top });
    scrolled.set(address, top);
  }, [key, address, back, missed, recent?.ready]);

  useLayoutEffect(() => {
    const results = scroller.current;
    if (hadKeyboard) results?.focus({ preventScroll: true });
    hadKeyboard = false;
    return () => { hadKeyboard = results !== null && results === document.activeElement; };
  }, []);

  function change(patch: Record<string, string | string[]>) {
    const next = new URLSearchParams(params);
    next.delete("page");
    for (const [name, value] of Object.entries(patch)) {
      next.delete(name);
      for (const entry of [value].flat()) if (entry) next.append(name, entry);
    }
    setParams(next);
  }
  async function clearHistory() {
    if (recent && await confirm({ title: t("Clear your view history? The artifacts themselves stay."), confirmLabel: t("Clear history"), danger: true })) recent.clear();
  }

  const visitor = isVisitor(listing);
  /** For a visitor, Public is the whole library. */
  const part = place !== "feed" && !(visitor && query.tags.length) && t(SCOPES.find(([scope]) => scope === place)![1]);
  const where = [folder?.name, part, ...query.tags].filter(Boolean).join(", ");
  const narrowed = Boolean(where) || folderId !== "all" || query.kind !== "all" || ("sharing" in query && query.sharing !== "all");
  const everywhere = narrowed && !visitor && <Button onClick={() => {
    change({ scope: "", folder: "", tag: "", kind: "", sharing: "" });
    // This button goes. The closed sidebar takes no keyboard, and then the page has it.
    document.getElementById("main")?.focus({ preventScroll: true });
    document.querySelector<HTMLInputElement>("aside input, .app-search input")?.focus();
  }}>{t("Search everywhere")}</Button>;

  const controls = (folder: Collection) => <FolderControls key={folder.id} folder={folder} local={!viewer} pins={pinnedCollections} onSaved={() => void revalidate()} onDeleted={() => change({ folder: "" })} />;
  const name = q ? <><span className="max-sm:hidden">{t("Results for “{q}”", { q })}</span><span className="sm:hidden">“{q}”</span></>
    : [folderId === "unfiled" && t("No collection"), where].filter(Boolean).join(", ") || t("All artifacts");
  const heading = hidden.length ? <>{name}{", " + hidden.join(", ")}</> : name;
  const filter = visitor && !query.tags.length ? undefined : filterIn(params);
  const menu = <>
    {(filtered || filter) && <FilterActions filter={q || hidden.length ? undefined : filter} pins={pinnedCollections}
      clear={() => change({ ...Object.fromEntries(FILTERS.map(name => [name, ""])), ...(!visitor && { scope: "", tab: "" }), ...(folderId === "unfiled" && { folder: "" }) })} />}
    {folder && !filtered && !filter && controls(folder)}
    {recent && recent.items.length > 0 && <PlaceMenu label={t("View history")}><MenuItem label={t("Clear history")} onClick={() => void clearHistory()} /></PlaceMenu>}
  </>;

  /** The library shows its collections as stacks. A search there also finds collections and templates, on its first page. */
  const library = !recent && place === "feed" && folderId === "all" && !hidden.length;
  /** Without entries from the server, the browser looks for these itself. */
  const searched = library && !entries && query.page === 0 ? q : "", picked = library && query.page === 0 && query.tags.length > 0;
  const matching = searched || picked ? folders?.filter(({ name, tags = [] }) => query.tags.every(tag => tags.includes(tag))
    && [name, ...tags].some(text => text.toLocaleLowerCase().includes(q.toLocaleLowerCase()))) ?? [] : [];
  const stacks = matching.length ? { folders: matching, actions: controls, group: false } : library && (!filtered || entries) && folders ? { folders, actions: controls, group: true } : undefined;
  const found = useFoundTemplates(templates && !picked ? searched : "");
  const shown = total + matching.length + found.templates.length;

  function empty(): [icon: ReactElement, title: string, text?: string, action?: ReactNode] {
    const nothing = t("Nothing here yet");
    if (q) return [<Search key="icon" />, t("Nothing found"), where ? t("Nothing in {place} matches “{q}”.", { place: where, q }) : t("No artifact matches “{q}”.", { q }), everywhere];
    if (filtered) return [<Search key="icon" />, t("Nothing found"), t("No artifact matches these filters.")];
    if (folder) return [<Folder key="icon" />, t("This collection is empty"), t("Move an artifact here from its “…” menu.")];
    if (recent) return [<Clock3 key="icon" />, nothing, t("Artifacts you open in this browser appear here.")];
    if (place === "pinned") return [<Shapes key="icon" />, nothing, t("Pin an artifact to find it here.")];
    if (place === "collab") return [<Shapes key="icon" />, nothing, t("Artifacts that people share with you appear here.")];
    if (place === "public") return [<Shapes key="icon" />, nothing, t("No artifact is public.")];
    return [<Shapes key="icon" />, nothing, t("Ask your agent to publish something, or upload a file."), <ButtonLink key="connect" href={path("/for-agents")}>{t("Connect an agent")}</ButtonLink>];
  }
  const [icon, title, text, action] = empty();

  return <>
    {itemActions.dialogs}
    <AppHead title={heading} menu={menu}
      count={<ResultCount data-feed-scope={place} data-result-count={shown}>{shown || null}</ResultCount>}
      actions={<>
        <DisplayMenu view={view} setView={setView} sort={query.sort} setSort={sort => change({ sort })}><FilterItems parts={!visitor} params={params} tags={listing.tagCounts?.map(({ tag }) => tag) ?? []} change={change} /></DisplayMenu>
        {!visitor && <UploadButton />}
      </>} />
    {missed && <div className="px-6 py-3 max-sm:px-4"><Banner again={() => void navigate({ pathname: "/", search: missed.search }, { replace: missed.stepped })}>
      {t("Could not load that part of the library.")}</Banner></div>}
    <div className={canvasClass} ref={scroller} tabIndex={-1} onScroll={({ currentTarget: { scrollTop } }) => { scrolled.set(key, scrollTop); scrolled.set(address, scrollTop); }}>
      {recent && !recent.ready ? <ResultsSkeleton view={view} />
        : items.length > 0 || shown > 0 ? <FeedResults view={view} items={items} entries={stacks?.group ? entries : undefined} stacks={stacks} actions={itemActions} removeRecent={recent?.remove}>
          {found.templates.map(item => <TemplateCard key={item.id} item={item} workspaceId={found.workspaceId} view={view} />)}
        </FeedResults>
        : <EmptyState icon={icon} title={title} actions={action}>{text}</EmptyState>}
      {(query.page > 0 || pages > 1) && <Pager page={query.page} pages={pages} onPage={page => change({ page: String(page) })} />}
    </div>
  </>;
}
