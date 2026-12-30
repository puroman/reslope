import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import type { CollectionReader } from "@reslope/contracts/browser";
import { Search } from "lucide-react";
import { Banner, Count, EmptyState, SearchField, Skeleton, Tabs, TabList, Tab, Tile } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { collectionPage, collectionParams } from "./core/collection";
import { gridClass, noticeClass, scrollClass } from "./classes";
import type { SiteAnchor } from "./model";
import { ResultsSkeleton } from "./results-skeleton";
import ArtifactCard from "./tile";

export type CollectionLinkProps = { children: ReactNode; className: string; href: string };
type Props = {
  Link: ComponentType<CollectionLinkProps>; SiteLink: SiteAnchor; accountSlot?: ReactNode;
  /** The page in place of a folder that shows nothing. */
  closed(state: Exclude<CollectionReader["state"], "ready">): ReactNode;
  apiUrl: string; token: string; homeHref: string;
  params: URLSearchParams; setParams(next: URLSearchParams, replace: boolean): void;
  t(text: string, values?: Record<string, string | number>): string;
};

/* On a phone it takes two rows: the name and the account, then the search. */
const barClass = cn(
  "app-head lib-collection-bar relative z-(--layer-header) flex min-h-13 flex-none items-center gap-3 px-6",
  "max-sm:flex-wrap max-sm:gap-y-1 max-sm:px-4 max-sm:py-2",
);

function useCollection(url: string) {
  const [attempt, retry] = useState(0);
  const [result, set] = useState<CollectionReader | "error" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const response = await fetch(url, { signal, credentials: "same-origin" });
        const body = response.ok ? await response.json() : "error";
        if (!signal.aborted) set(body);
      } catch { if (!signal.aborted) set("error"); }
    }
    void read();
    return () => controller.abort();
  }, [url, attempt]);
  return { result, reload() { set(null); retry(value => value + 1); } };
}

/** The filters as last chosen here. The address follows once the server has answered, and until then it must not undo them. */
function useFilters(params: URLSearchParams, setParams: Props["setParams"]) {
  const [chosen, choose] = useState<{ params: URLSearchParams; passed: string[] } | null>(null);
  const address = params.toString();
  const current = chosen?.passed.includes(address) ? chosen : { params, passed: [address] };
  useEffect(() => {
    const back = () => choose(null);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  return [current.params, (next: URLSearchParams, replace: boolean) => {
    const passed = address === current.params.toString() ? [address] : current.passed;
    choose({ params: next, passed: [...passed, next.toString()] });
    setParams(next, replace);
  }] as const;
}

function Documents({ items, SiteLink, token, t }: Pick<Props, "SiteLink" | "token" | "t"> & Pick<CollectionReader, "items">) {
  if (!items.length) return <EmptyState title={t("Nothing found")} icon={<Search />} />;
  // Older servers omit thumbnailVersion. A new server sends null while no matching capture exists.
  return <div className={gridClass}>{items.map(({ slug, title, updatedAt, kind = "single", documentFormat, illustration, thumbnailVersion = String(updatedAt) }) =>
    <ArtifactCard key={slug} SiteLink={SiteLink} site={{ slug, title, updatedAt, kind, documentFormat, illustration, thumbnailVersion: thumbnailVersion ?? undefined }}
      preview="" href={"/s/" + encodeURIComponent(slug) + "?collection=" + encodeURIComponent(token)} />)}</div>;
}

export function CollectionView({ Link, SiteLink, params: address, setParams: setAddress, homeHref, apiUrl, accountSlot, closed, t, token }: Props) {
  const { siteName } = useUi();
  const { result, reload } = useCollection(apiUrl);
  const [params, setParams] = useFilters(address, setAddress);
  const data = result && result !== "error" && result.state === "ready" ? result : null;
  const { query, selected, tabs, available, shown, reset } = collectionPage(data, params, t);
  useEffect(() => {
    if (!reset) return;
    const next = new URLSearchParams(params);
    next.delete("folder");
    setParams(next, true);
  }, [reset, params, setParams]);
  if (result && result !== "error" && result.state !== "ready") return <main id="main" tabIndex={-1} className="lib-collection">{closed(result.state)}</main>;
  const search = t("Search");
  const name = data?.name === "My entire collection" ? t("Library") : data?.name;
  return <div className="lib-collection flex h-dvh flex-col bg-background text-foreground">
    <header className={barClass}>
      <Link href={homeHref} className="app-brand inline-flex items-center text-foreground no-underline"><Tile label={t("{siteName} home", { siteName })} /></Link>
      <div className="app-title flex min-w-0 flex-1 items-baseline gap-2 max-sm:flex-col max-sm:gap-0">
        <h1 className="app-heading m-0 max-w-full truncate text-[17px]/6 font-semibold sm:text-base">{name ?? (result === "error" ? t("Shared folder") : <Skeleton width="8rem" />)}</h1>
        {data?.owner && <span className="max-w-full truncate text-[13px]/[18px] text-muted-foreground sm:text-xs">{t("Shared by {name}", { name: data.owner })}</span>}
      </div>
      {result !== "error" && <div className="w-55 flex-none max-sm:order-1 max-sm:w-full"><SearchField className="h-8 min-h-0 sm:h-7 sm:min-h-0" value={query} disabled={!data} aria-label={search} placeholder={search}
        onChange={e => setParams(collectionParams(params, selected.id, e.target.value), true)} /></div>}
      {accountSlot}
    </header>
    <main tabIndex={-1} className="flex min-h-0 flex-1 flex-col focus-visible:outline-none" id="main">
      {result === "error" ? <div className={noticeClass}><Banner again={reload}>{t("Could not load the artifacts.")}</Banner></div>
      : !data ? <div className={scrollClass}><ResultsSkeleton count={8} /></div>
      : <section aria-label={selected.name} className={scrollClass}>
        {available && <Tabs className="px-6 pt-1 pb-2 max-sm:overflow-x-auto max-sm:px-4 max-sm:[scrollbar-width:none]" value={selected.id || "all"} onValueChange={value => setParams(collectionParams(params, value === "all" ? "" : String(value), query), false)}>
          <TabList aria-label={t("Folders")}>{tabs.map(({ id, name, count }) =>
            <Tab value={id || "all"} key={id || "all"}>{name}<Count>{count}</Count></Tab>)}</TabList>
        </Tabs>}
        <span role="status" className="sr-only">{query && t(shown.length === 1 ? "1 artifact found" : "{n} artifacts found", { n: shown.length })}</span>
        <Documents items={shown} SiteLink={SiteLink} t={t} token={token} />
      </section>}
    </main>
  </div>;
}
