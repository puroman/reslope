import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useRouteLoaderData, useSearchParams } from "react-router";
import { useWorkspaceAccount } from "./use-workspace-account";
import { PackageUploadHint } from "@reslope/ui/account/package-jobs";
import { usePackageJobs } from "@reslope/ui/account/use-package-jobs";
import { usePins } from "@reslope/ui/feed/use-pins";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { useUi } from "@reslope/ui/runtime";
import { FeedUpload } from "@reslope/ui/upload/feed-upload";
import type { PublishActions } from "@reslope/ui/upload/publish-actions";
import { RailSearch, useFeedRail } from "@reslope/ui/feed/rail-header";
import { useRecentShelf } from "@reslope/ui/feed/use-recent-shelf";
import { recentListing } from "./recent-directory";
import { Collections } from "./collections";
import { Directory } from "./directory";
import { hasTemplates, isVisitor, localSidebar, type HomePage, type Presentation } from "./presentation";
import { FeedFilters, type FilterChange } from "./feed-filters";
import { AppShell } from "./app-shell";
import { useLocalFolders } from "./page-workspace";
import { SessionGuard } from "./session-guard";
import { TemplateLibrary, TEMPLATES_MARK } from "./templates";
import { LIBRARY_CHANGED } from "./use-fresh-library";
import { usePinnedCollections } from "./use-pinned-collections";

function usePublishActions(): PublishActions {
  const { request } = useUi();
  const navigate = useNavigate();
  return {
    write: request,
    published: (slug, asTemplate) => {
      void navigate("/s/" + encodeURIComponent(slug) + "?published=1", asTemplate ? { state: { asTemplate: true } } : undefined);
    },
  };
}

function JobHint({ versionId, userId }: { versionId: string; userId: string | null | undefined }) {
  const model = usePackageJobs(userId), done = model.jobs.some(job => job.versionId === versionId && job.status === "completed");
  useEffect(() => { if (done) window.dispatchEvent(new Event(LIBRARY_CHANGED)); }, [done]);
  return <PackageUploadHint versionId={versionId} model={model} />;
}

export function FeedWorkspace({ children, signInEnabled, listing }: {
  children: ReactNode; signInEnabled: boolean; listing?: Presentation;
}) {
  const { t, locale } = useUi();
  const actions = usePublishActions();
  const hasViewer = Boolean(listing?.viewer);
  const anonymous = listing?.anonymous;
  const pins = usePins(null);
  const localFolders = useLocalFolders();
  const rail = useFeedRail({ mobile: !import.meta.env.VITE_DESKTOP });
  const [params, setParams] = useSearchParams();
  const place = params.get("scope") ?? params.get("tab");
  const recent = place === "recent", grouped = place === "collections" && !params.has("folder") && !isVisitor(listing);
  const known = useMemo(() => listing?.items.map(({ id: slug, title, kind, updatedAt, versionCount, takenDownAt, authorName, status }) => ({
    slug, title, kind, ...(updatedAt !== undefined && { updatedAt }), ...(versionCount !== undefined && { versionCount }),
    ...(authorName !== undefined && { authorName }), takenDownAt, status,
  })) ?? [], [listing?.items]);
  const shelf = useRecentShelf(known, { verify: recent, signedIn: hasViewer });
  const anonymousListing = useMemo(() => {
    if (!anonymous || !listing || !("folder" in listing.query)) return undefined;
    const query = listing.query;
    const owned = anonymous.owned;
    const all = new Map([...anonymous.public, ...owned].map(site => [site.slug, site]));
    let source = query.scope === "public" ? anonymous.public : query.scope === "collab" ? [] : query.scope === "pinned" ? pins.slugs.flatMap(slug => all.has(slug) ? [all.get(slug)!] : []) : owned;
    if (query.folder === "unfiled") source = source.filter(site => !localFolders.assign[site.slug]);
    else if (localFolders.folders.some(folder => folder.id === query.folder)) source = source.filter(site => localFolders.assign[site.slug] === query.folder);
    if (query.kind !== "all") source = source.filter(site => site.kind === query.kind);
    if (query.q) source = source.filter(site => (site.title + " " + site.slug).toLowerCase().includes(query.q.toLowerCase()));
    source = [...source].sort(query.sort === "title" ? (a,b) => a.title.localeCompare(b.title, locale) : (a,b) => b.updatedAt - a.updatedAt);
    const total = source.length;
    const pageSize = query.pageSize ?? DIRECTORY_PAGE_SIZE;
    const page = Math.min(query.page, Math.max(0, Math.ceil(total / pageSize) - 1));
    const items = source.slice(page * pageSize, (page + 1) * pageSize).map(site => ({ ...site, id: site.slug, pinned: pins.pinnedSet.has(site.slug), folderId: localFolders.assign[site.slug], permissions: anonymous.permissions[site.slug] }));
    return { ...listing, query: { ...query, page }, items, total, ...localSidebar(anonymous, pins.slugs, localFolders) };
  }, [anonymous, listing, locale, pins.slugs, pins.pinnedSet, localFolders]);
  const navigationListing = recent || !listing ? recentListing(shelf, params, locale, anonymousListing ?? listing, anonymous && pins.pinnedSet) : anonymousListing ?? listing;
  const pinnedCollections = usePinnedCollections(navigationListing);
  const search = params.get("q") ?? "";
  const home = useRouteLoaderData<HomePage>("home"), missed = home?.missed;
  const navigate = useNavigate(), location = useLocation(), asked = location.hash === TEMPLATES_MARK;
  const [templates, setTemplates] = useState(false);
  function closeTemplates() {
    setTemplates(false);
    if (asked) void navigate({ pathname: location.pathname, search: location.search }, { replace: true, preventScrollReset: true });
  }
  const [draft, setDraft] = useState(search);
  const lastSubmission = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const change = (patch: Parameters<FilterChange>[0], replace = false) => {
    setParams(current => {
      const next = new URLSearchParams(current);
      // Old addresses name the place in "tab".
      if (next.has("tab") && !next.has("scope")) next.set("scope", next.get("tab")!);
      next.delete("page"); next.delete("tab");
      for (const [key, value] of Object.entries(patch)) {
        next.delete(key);
        for (const entry of Array.isArray(value) ? value : [value]) if (entry) next.append(key, entry);
      }
      return next;
    }, { replace, preventScrollReset: true });
  };
  const searchFor = (value: string) => {
    clearTimeout(timer.current);
    lastSubmission.current = value.trim();
    // The page of collections has nothing to search, so the whole library answers.
    change({ q: value.trim() || null, ...(grouped && { scope: null }) }, true);
  };
  const changeSearch = (value: string) => {
    clearTimeout(timer.current);
    setDraft(value);
    timer.current = setTimeout(() => searchFor(value), 220);
  };
  const enterSearch = () => {
    if (draft.trim() !== search) searchFor(draft);
    rail.showResults();
  };
  // A search that could not be loaded stays in the field, and so does an empty one.
  const wanted = missed ? new URLSearchParams(missed.search).get("q") ?? "" : search;
  useEffect(() => {
    if (lastSubmission.current !== wanted) setDraft(wanted);
    lastSubmission.current = null;
  }, [wanted, missed]);
  useEffect(() => {
    // Back and forward also drop what was typed but not searched yet.
    const moved = () => { clearTimeout(timer.current); setDraft(new URLSearchParams(window.location.search).get("q") ?? ""); };
    window.addEventListener("popstate", moved);
    return () => { clearTimeout(timer.current); window.removeEventListener("popstate", moved); };
  }, []);
  const closeRail = () => rail.setMobileRailOpen(false);
  const { account, refreshAuth } = useWorkspaceAccount(signInEnabled);
  const content = grouped ? <Collections folders={navigationListing.folders ?? []} pins={pinnedCollections} create={anonymous ? localFolders.create : undefined}
    open={id => change({ scope: null, folder: id })} /> : recent ? <Directory listing={navigationListing} recent={shelf} t={t} /> : anonymousListing ? <Directory listing={anonymousListing} t={t} /> : children;
  const person = account.loading || account.error ? undefined : !account.user || account.user.guest ? null : account.user.id;
  const workspace = <FeedUpload {...actions} closed={isVisitor(listing)} guest={listing?.viewer?.guest} account={person} renderJob={versionId =>
    <JobHint versionId={versionId} userId={account.loading ? undefined : account.user?.id ?? null} />}><AppShell rail={rail} account={account} hasSessionHint={hasViewer} refreshAuth={refreshAuth}
    search={(listing || recent) && <RailSearch value={draft} inputRef={rail.searchInputRef} change={changeSearch} enter={enterSearch} />}
    side={<FeedFilters listing={navigationListing} visitor={isVisitor(navigationListing)} place={recent ? "recent" : grouped ? "collections" : undefined} close={closeRail}
      collections={pinnedCollections} openTemplates={hasTemplates(home, navigationListing) ? () => setTemplates(true) : undefined}
      change={patch => { clearTimeout(timer.current); setDraft(""); change(patch); }} />}>
    {content}
    {(templates || asked) && hasTemplates(home, navigationListing) && <TemplateLibrary isAdmin={account.isAdmin} privateUpload={Boolean(home?.instance?.features?.includes("start-private"))} close={closeTemplates} />}
  </AppShell></FeedUpload>;
  return listing?.viewer ? <SessionGuard feedIdentityDigest={listing.viewer.identityDigest}>{workspace}</SessionGuard> : workspace;
}
