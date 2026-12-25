import { useCallback, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { BrowserAccount } from "@reslope/contracts/browser";
import { createFolder, EMPTY_FOLDERS, FOLDERS_KEY, newFolderId, parseFolders, serializeFolders } from "@reslope/contracts/folders";
import { useAccountLookup } from "@reslope/ui/account/account-lookup";
import { scrollClass } from "@reslope/ui/feed/classes";
import { RailSearch, useFeedRail } from "@reslope/ui/feed/rail-header";
import { useLocalJson, writeLocal } from "@reslope/ui/local-store";
import { useUi } from "@reslope/ui/runtime";
import { AppHead, AppShell } from "./app-shell";
import { FeedFilters } from "./feed-filters";
import { SessionGuard } from "./session-guard";
import { sha256Hex } from "./sha256";

/** Folders of an installation without accounts. They live in this browser. */
export function useLocalFolders() {
  const folders = useLocalJson(FOLDERS_KEY, parseFolders, EMPTY_FOLDERS);
  function create(name: string) {
    const id = newFolderId(), result = createFolder(folders, name, id, Date.now());
    return result !== folders && writeLocal(FOLDERS_KEY, serializeFolders(result)) ? id : null;
  }
  return { ...folders, create };
}

/** Settings and the agent guide, beside the same sidebar as the library. None of its places is the current one. */
export function PageWorkspace({ title, account, children }: { title: string; account: BrowserAccount; children: ReactNode }) {
  const { json } = useUi();
  const navigate = useNavigate();
  const rail = useFeedRail(), local = useLocalFolders();
  const [search, setSearch] = useState("");
  const { user } = account, anonymous = !user && !account.oidcEnabled, visitor = !user && !anonymous;
  const saved = useAccountLookup(user?.id, useCallback(async () =>
    (await json<{ folders: { id: string; name: string }[] }>("/api/v1/me/folders")).folders, [json]));
  function open(patch: Record<string, string | string[] | null>) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(patch)) for (const entry of Array.isArray(value) ? value : [value]) if (entry) query.append(key, entry);
    void navigate("/" + (query.size ? "?" + query : ""));
  }

  const page = <AppShell rail={rail} account={account} hasSessionHint={Boolean(user)}
    side={<FeedFilters listing={{ folders: anonymous ? local.folders : saved.value }} visitor={visitor} recent={false} createLocalFolder={anonymous ? local.create : undefined}
      close={() => rail.setMobileRailOpen(false)} change={open}
      search={<form className="mb-2" onSubmit={event => { event.preventDefault(); open({ q: search.trim(), scope: visitor ? "public" : null }); }}>
        <RailSearch value={search} inputRef={rail.searchInputRef} change={setSearch} />
      </form>} />}>
    <AppHead title={title} />
    <div className={scrollClass}>{children}</div>
  </AppShell>;
  return user ? <SessionGuard feedIdentityDigest={sha256Hex(user.id)}>{page}</SessionGuard> : page;
}
