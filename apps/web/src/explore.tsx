import { useEffect, useState, useSyncExternalStore } from "react";
import { useNavigate, useNavigation, useSearchParams } from "react-router";
import ArtifactCard from "@reslope/ui/feed/artifact-card";
import { DirectoryNavigation } from "@reslope/ui/feed/directory-navigation";
import { ExploreResults } from "@reslope/ui/feed/explore-results";
import { useUi } from "@reslope/ui/runtime";
import { useFeedRail } from "@reslope/ui/feed/rail-header";
import { AppHead, AppShell } from "./app-shell";
import { ExploreFilters } from "./feed-filters";
import { FeedLink } from "./feed-item-actions";
import type { Presentation } from "./presentation";
import { useWorkspaceAccount } from "./use-workspace-account";

export function ExploreWorkspace({ signInEnabled, listing }: { signInEnabled: boolean; listing: Presentation }) {
  const { account, refreshAuth } = useWorkspaceAccount(signInEnabled);
  const rail = useFeedRail(false);
  return <AppShell rail={rail} account={account} refreshAuth={refreshAuth} searchable={false} current="explore"
    side={<ExploreFilters signedIn={Boolean(account.user)} close={() => rail.setMobileRailOpen(false)} />}>
    <Explore listing={listing} />
  </AppShell>;
}

export function Explore({ listing }: { listing: Presentation }) {
  const { t } = useUi();
  const navigate = useNavigate();
  const pending = useNavigation().state !== "idle";
  const [params] = useSearchParams();
  const query = params.toString();
  const [navigation] = useState(() => new DirectoryNavigation(query, search => {
    void navigate({ pathname: "/explore", search }, { replace: true, preventScrollReset: true });
  }, () => {}));
  const draft = useSyncExternalStore(navigation.subscribe, navigation.snapshot, navigation.snapshot);
  useEffect(() => { navigation.receive(query); }, [navigation, query]);
  useEffect(() => { if (!pending) navigation.finish(query); }, [navigation, pending, query]);
  useEffect(() => {
    const restore = () => navigation.receive(new URLSearchParams(window.location.search).toString(), true);
    window.addEventListener("popstate", restore);
    return () => { window.removeEventListener("popstate", restore); navigation.dispose(); };
  }, [navigation]);
  return <>
    <AppHead title={t("Explore")} />
    <ExploreResults resultKey={`${listing.query.q ?? ""}|${listing.query.sort}|${listing.query.page}|${listing.query.pageSize ?? ""}`} q={draft} sort={listing.query.sort} page={listing.query.page} pageSize={listing.query.pageSize} total={listing.total}
      empty={!listing.items.length} pending={pending} onSearch={q => navigation.change("q", q, q ? 250 : 0)}
      onSort={sort => navigation.change("sort", sort)} onPage={page => navigation.change("page", page)}>
      {listing.items.map(item => <div key={item.id} className="lib-item" data-artifact-id={item.id}>
        <ArtifactCard site={{ ...item, slug: item.id, updatedAt: item.updatedAt ?? 0 }} SiteLink={FeedLink} />
      </div>)}
    </ExploreResults>
  </>;
}
