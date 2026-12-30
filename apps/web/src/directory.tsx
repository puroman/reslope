import { TemplatesButton } from "./templates";
import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { Clock3, Folder, Search, Shapes, X } from "lucide-react";
import { useLocation, useNavigate, useRevalidator, useRouteLoaderData, useSearchParams } from "react-router";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { Banner, Button, ButtonLink, EmptyState, MenuItem, Tooltip, useConfirm } from "@reslope/ui/design";
import { cn } from "@reslope/ui/cn";
import { scrollClass } from "@reslope/ui/feed/classes";
import { Pager } from "@reslope/ui/feed/pager";
import { ResultsSkeleton } from "@reslope/ui/feed/results-skeleton";
import { useFeedView } from "@reslope/ui/feed/use-feed-view";
import type { RecentShelf } from "@reslope/ui/feed/use-recent-shelf";
import { DisplayMenu } from "@reslope/ui/feed/view-switch";
import { useUi } from "@reslope/ui/runtime";
import { UploadButton } from "@reslope/ui/upload/feed-upload";
import { AppHead, ResultCount } from "./app-shell";
import { FILTERS, SCOPES } from "./feed-filters";
import { useFeedItemActions } from "./feed-item-actions";
import { FeedResults } from "./feed-results";
import { FolderControls, PlaceMenu } from "./folder-controls";
import type { translator } from "./i18n";
import { isVisitor, type HomePage, type Presentation } from "./presentation";
import { useFreshLibrary } from "./use-fresh-library";

/** How far each entry of the history was scrolled, and each address when it was last open, for the ways back to them. */
const scrolled = new Map<string, number>();
/** The keyboard was at the results, as after a search. The next ones, which are built anew, take it over. */
let hadKeyboard = false;

export function Directory({ listing, t, recent }: { listing: Presentation; recent?: RecentShelf; t: ReturnType<typeof translator> }) {
  const { path } = useUi();
  const [params, setParams] = useSearchParams();
  const { view, setView: keepView } = useFeedView(params.get("view"));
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
  const templates = Boolean(listing.viewer && !listing.viewer.guest && home?.instance?.features?.includes("template-library"));
  const scroller = useRef<HTMLDivElement>(null);
  useFreshLibrary(scroller, !missed && !recent && !isVisitor(listing));
  const address = pathname + search, back = Boolean(state?.back);
  const itemActions = useFeedItemActions(listing, templates);
  const { items, total, query, folders, viewer } = listing;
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

  function change(patch: Record<string, string>) {
    const next = new URLSearchParams(params);
    next.delete("page");
    for (const [name, value] of Object.entries(patch)) if (value) next.set(name, value); else next.delete(name);
    setParams(next);
  }
  async function clearHistory() {
    if (recent && await confirm({ title: t("Clear your view history? The artifacts themselves stay."), confirmLabel: t("Clear history"), danger: true })) recent.clear();
  }

  const where = folder?.name ?? (place === "feed" ? query.tags.join(", ") : t(SCOPES.find(([scope]) => scope === place)![1]));
  const narrowed = Boolean(where) || folderId !== "all" || query.kind !== "all" || ("sharing" in query && query.sharing !== "all");
  const everywhere = narrowed && !isVisitor(listing) && <Button onClick={() => {
    change({ scope: "", folder: "", tag: "", kind: "", sharing: "" });
    // This button goes. The closed sidebar takes no keyboard, and then the page has it.
    document.getElementById("main")?.focus({ preventScroll: true });
    document.getElementById("feed-filters")?.querySelector("input")?.focus();
  }}>{t("Search everywhere")}</Button>;

  const name = q ? <><span className="max-sm:hidden">{t("Results for “{q}”", { q })}</span><span className="sm:hidden">“{q}”</span></>
    : folder?.name ?? (folderId === "unfiled" ? t("No folder") : query.tags.join(", ") || t(SCOPES.find(([scope]) => scope === place)![1]));
  const heading = hidden.length ? <>{name}{", " + hidden.join(", ")}</> : name;
  const menu = filtered ? <Tooltip label={t("Clear filters")}>
    <Button variant="ghost" size="sm" iconOnly aria-label={t("Clear filters")} onClick={() => change({ ...Object.fromEntries(FILTERS.map(filter => [filter, ""])), ...(folderId === "unfiled" && { folder: "" }) })}><X aria-hidden="true" /></Button>
  </Tooltip> : folder
    ? <FolderControls key={folderId} folder={folder} local={!viewer} onSaved={() => void revalidate()} onDeleted={() => change({ folder: "" })} />
    : recent && recent.items.length > 0 && <PlaceMenu label={t("View history")}><MenuItem label={t("Clear history")} onClick={() => void clearHistory()} /></PlaceMenu>;

  function empty(): [icon: ReactElement, title: string, text?: string, action?: ReactNode] {
    const nothing = t("Nothing here yet");
    if (q) return [<Search key="icon" />, t("Nothing found"), where ? t("Nothing in {place} matches “{q}”.", { place: where, q }) : t("No artifact matches “{q}”.", { q }), everywhere];
    if (filtered) return [<Search key="icon" />, t("Nothing found"), t("No artifact matches these filters.")];
    if (folder) return [<Folder key="icon" />, t("This folder is empty"), t("Move an artifact here from its “…” menu.")];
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
      count={<ResultCount data-feed-scope={place} data-result-count={total}>{total || null}</ResultCount>}
      actions={<>
        <DisplayMenu view={view} setView={setView} sort={query.sort} setSort={sort => change({ sort })} />
        {templates && <TemplatesButton privateUpload={Boolean(home?.instance?.features?.includes("start-private"))} />}
        {!isVisitor(listing) && <UploadButton />}
      </>} />
    {missed && <div className="px-6 pb-3 max-sm:px-4"><Banner again={() => void navigate({ pathname: "/", search: missed.search }, { replace: missed.stepped })}>
      {t("Could not load that part of the library.")}</Banner></div>}
    <div className={cn(scrollClass, "outline-none")} ref={scroller} tabIndex={-1} onScroll={({ currentTarget: { scrollTop } }) => { scrolled.set(key, scrollTop); scrolled.set(address, scrollTop); }}>
      {recent && !recent.ready ? <ResultsSkeleton />
        : items.length > 0 ? <FeedResults view={view} items={items} actions={itemActions} removeRecent={recent?.remove} />
        : <EmptyState icon={icon} title={title} actions={action}>{text}</EmptyState>}
      {(query.page > 0 || pages > 1) && <Pager page={query.page} pages={pages} onPage={page => change({ page: String(page) })} />}
    </div>
  </>;
}
