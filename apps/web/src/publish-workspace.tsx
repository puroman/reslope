import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useWorkspaceAccount } from "./use-workspace-account";
import { PackageUploadHint } from "@reslope/ui/account/package-jobs";
import { usePackageJobs } from "@reslope/ui/account/use-package-jobs";
import { usePins } from "@reslope/ui/feed/use-pins";
import { useLocalJson, writeLocal } from "@reslope/ui/local-store";
import { EMPTY_FOLDERS, FOLDERS_KEY, parseFolders, createFolder, newFolderId, serializeFolders } from "@reslope/contracts/folders";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { useUi } from "@reslope/ui/runtime";
import { FeedUpload } from "@reslope/ui/upload/feed-upload";
import PublishFromPage from "@reslope/ui/upload/publish-from-page";
import type { PublishActions } from "@reslope/ui/upload/publish-actions";
import { RailSearch, useFeedRail } from "@reslope/ui/feed/rail-header";
import { useRecentShelf } from "@reslope/ui/feed/use-recent-shelf";
import { recentListing } from "./recent-directory";
import { Directory } from "./directory";
import type { Presentation } from "./presentation";
import { FeedFilters, type FilterChange } from "./feed-filters";
import { AppShell } from "./app-shell";
import { SessionGuard } from "./account-page";

function usePublishActions(): PublishActions {
  const { request } = useUi();
  const navigate = useNavigate();
  return {
    write: request,
    published: (slug) => {
      void navigate("/s/" + encodeURIComponent(slug) + "?published=1");
    },
  };
}

export function PageReceiver() {
  return <div className="pfp [--focus-height:calc(100dvh-var(--workspace-header-height)-4rem)]"><PublishFromPage {...usePublishActions()} /></div>;
}

function JobHint({ versionId, userId }: { versionId: string; userId: string | null | undefined }) {
  return <PackageUploadHint versionId={versionId} model={usePackageJobs(userId)} />;
}

export function FeedWorkspace({ children, signInEnabled, listing }: {
  children: ReactNode; signInEnabled: boolean; listing?: Presentation;
}) {
  const { t, locale } = useUi();
  const actions = usePublishActions();
  const hasViewer = Boolean(listing?.viewer);
  const anonymous = listing?.anonymous;
  const pins = usePins(null);
  const localFolders = useLocalJson(FOLDERS_KEY, parseFolders, EMPTY_FOLDERS);
  const rail = useFeedRail();
  const [params, setParams] = useSearchParams();
  const recent = (params.get("scope") ?? params.get("tab")) === "recent";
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
    const counts = { single: 0, folder: 0, document: 0 };
    for (const site of source) counts[site.kind]++;
    if (query.folder === "unfiled") source = source.filter(site => !localFolders.assign[site.slug]);
    else if (localFolders.folders.some(folder => folder.id === query.folder)) source = source.filter(site => localFolders.assign[site.slug] === query.folder);
    if (query.kind !== "all") source = source.filter(site => site.kind === query.kind);
    if (query.q) source = source.filter(site => (site.title + " " + site.slug).toLowerCase().includes(query.q.toLowerCase()));
    source = [...source].sort(query.sort === "title" ? (a,b) => a.title.localeCompare(b.title, locale) : (a,b) => b.updatedAt - a.updatedAt);
    const total = source.length;
    const pageSize = query.pageSize ?? DIRECTORY_PAGE_SIZE;
    const page = Math.min(query.page, Math.max(0, Math.ceil(total / pageSize) - 1));
    const items = source.slice(page * pageSize, (page + 1) * pageSize).map(site => ({ ...site, id: site.slug, pinned: pins.pinnedSet.has(site.slug), folderId: localFolders.assign[site.slug], permissions: anonymous.permissions[site.slug] }));
    return { ...listing, query: { ...query, page }, items, total, pinnedSites: pins.slugs.flatMap(slug => all.has(slug) ? [all.get(slug)!] : []).slice(0, 8), kindCounts: counts, publicCount: anonymous.public.length, folders: localFolders.folders,
      scopeCounts: { all: owned.length, owned: owned.length, shared: 0, pinned: pins.slugs.filter(slug => all.has(slug)).length },
      folderCounts: { all: owned.length, unfiled: owned.filter(site => !localFolders.assign[site.slug]).length, byId: Object.fromEntries(localFolders.folders.map(folder => [folder.id, owned.filter(site => localFolders.assign[site.slug] === folder.id).length])) } };
  }, [anonymous, listing, locale, pins.slugs, pins.pinnedSet, localFolders]);
  const navigationListing = recent || !listing ? recentListing(shelf, params, locale, listing) : anonymousListing ?? listing;
  const search = params.get("q") ?? "";
  const [draft, setDraft] = useState(search);
  const lastSubmission = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const change: FilterChange = patch => {
    setParams(current => {
      const next = new URLSearchParams(current);
      next.delete("page"); next.delete("tab");
      for (const [key, value] of Object.entries(patch)) {
        next.delete(key);
        for (const entry of Array.isArray(value) ? value : [value]) if (entry) next.append(key, entry);
      }
      return next;
    }, { replace: true, preventScrollReset: true });
  };
  const changeSearch = (value: string) => {
    clearTimeout(timer.current);
    setDraft(value);
    timer.current = setTimeout(() => {
      lastSubmission.current = value.trim();
      change({ q: value.trim() || null });
    }, 220);
  };
  useEffect(() => {
    if (lastSubmission.current !== search) setDraft(search);
    lastSubmission.current = null;
  }, [search]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const closeRail = () => rail.setMobileRailOpen(false);
  const { account, refreshAuth } = useWorkspaceAccount(signInEnabled);
  const searchable = hasViewer || Boolean(anonymous) || recent;
  const content = recent ? <Directory listing={navigationListing} recent={shelf} t={t} /> : anonymousListing ? <Directory listing={anonymousListing} t={t} /> : children;
  const workspace = <AppShell rail={rail} account={account} hasSessionHint={hasViewer} refreshAuth={refreshAuth}
    searchable={searchable}
    upload={<FeedUpload {...actions} renderJob={versionId =>
      <JobHint versionId={versionId} userId={account.loading ? undefined : account.user?.id ?? null} />} />}
    side={<FeedFilters listing={navigationListing} createLocalFolder={anonymous ? name => { const id = newFolderId(); const result = createFolder(localFolders, name, id, Date.now()); return result !== localFolders && writeLocal(FOLDERS_KEY, serializeFolders(result)) ? id : null; } : undefined} recent={recent} recentCount={shelf.items.length} close={closeRail}
      search={searchable && <div className="mb-2"><RailSearch value={draft} inputRef={rail.searchInputRef} change={changeSearch} /></div>}
      change={patch => { clearTimeout(timer.current); change({ q: draft.trim() || null, ...patch }); }} />}>
    {content}
  </AppShell>;
  return listing?.viewer ? <SessionGuard feedIdentityDigest={listing.viewer.identityDigest}>{workspace}</SessionGuard> : workspace;
}
