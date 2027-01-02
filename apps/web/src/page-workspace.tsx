import { useCallback, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { BrowserAccount } from "@reslope/contracts/browser";
import type { AnonymousFeedPage, FeedPage } from "@reslope/contracts/directory";
import type { PublicInstance } from "@reslope/contracts/instance";
import { createFolder, EMPTY_FOLDERS, FOLDERS_KEY, newFolderId, parseFolders, serializeFolders } from "@reslope/contracts/folders";
import { useAccountLookup } from "@reslope/ui/account/account-lookup";
import { scrollClass } from "@reslope/ui/feed/classes";
import { RailSearch, useFeedRail } from "@reslope/ui/feed/rail-header";
import { usePins } from "@reslope/ui/feed/use-pins";
import { useLocalJson, writeLocal } from "@reslope/ui/local-store";
import { useUi } from "@reslope/ui/runtime";
import { AppHead, AppShell } from "./app-shell";
import { FeedFilters } from "./feed-filters";
import { hasTemplates, localSidebar, sidebarOf } from "./presentation";
import { SessionGuard } from "./session-guard";
import type { Rail } from "./sidebar-controls";
import { sha256Hex } from "./sha256";
import { usePinnedCollections } from "./use-pinned-collections";

/** Folders of an installation without accounts. They live in this browser. */
export function useLocalFolders() {
  const folders = useLocalJson(FOLDERS_KEY, parseFolders, EMPTY_FOLDERS);
  function create(name: string) {
    const id = newFolderId(), result = createFolder(folders, name, id, Date.now());
    return result !== folders && writeLocal(FOLDERS_KEY, serializeFolders(result)) ? id : null;
  }
  return { ...folders, create };
}

const NOTHING: AnonymousFeedPage = { owned: [], public: [], permissions: {} };

/** What the sidebar shows beside a page that is not the library. None of its places is the current one. */
export function usePageSidebar({ account, instance, rail }: { account: BrowserAccount; instance?: PublicInstance; rail: Rail }) {
  const { json } = useUi();
  const navigate = useNavigate();
  const pins = usePins(null), local = useLocalFolders();
  const [search, setSearch] = useState("");
  const { user } = account, anonymous = !user && !account.oidcEnabled, visitor = !user && !anonymous;
  const owned = useAccountLookup(user?.id, useCallback(async () => sidebarOf(await json<FeedPage>("/api/v1/feed")), [json]));
  const here = useAccountLookup(anonymous ? "local" : undefined, useCallback(() => json<AnonymousFeedPage>("/api/v1/anonymous-feed"), [json]));
  const viewer = user ? { identityDigest: sha256Hex(user.id), name: user.displayName, guest: Boolean(user.guest) } : undefined;
  const listing = anonymous ? localSidebar(here.value ?? NOTHING, pins.slugs, local) : owned.value ?? {};
  const collections = usePinnedCollections({ viewer, anonymous: anonymous ? here.value ?? NOTHING : undefined, ...listing });
  function open(patch: Record<string, string | string[] | null>) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(patch)) for (const entry of Array.isArray(value) ? value : [value]) if (entry) query.append(key, entry);
    void navigate("/" + (query.size ? "?" + query : ""));
  }
  return {
    viewer,
    search: <form onSubmit={event => { event.preventDefault(); open({ q: search.trim(), scope: visitor ? "public" : null }); }}>
      <RailSearch value={search} inputRef={rail.searchInputRef} change={setSearch} />
    </form>,
    side: <FeedFilters listing={listing} visitor={visitor} alone={anonymous} collections={collections} templates={hasTemplates({ instance }, { viewer })}
      close={() => rail.setMobileRailOpen(false)} change={open} />,
  };
}

/** Settings, the inbox and the agent guide, beside the same sidebar as the library. Without a title the page brings its own head. */
export function PageWorkspace({ title, account, instance, children }: { title?: string; account: BrowserAccount; instance?: PublicInstance; children: ReactNode }) {
  const rail = useFeedRail({ mobile: !import.meta.env.VITE_DESKTOP }), { viewer, search, side } = usePageSidebar({ account, instance, rail });
  const page = <AppShell rail={rail} account={account} hasSessionHint={Boolean(account.user)} search={search} side={side}>
    {title ? <><AppHead title={title} /><div className={scrollClass}>{children}</div></> : children}
  </AppShell>;
  return viewer ? <SessionGuard feedIdentityDigest={viewer.identityDigest}>{page}</SessionGuard> : page;
}
