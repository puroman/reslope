import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import type { CollectionReader } from "@reslope/contracts/browser";
import { Eye, MessageSquare, Link2, Search } from "lucide-react";
import { Banner, Button, ButtonLink, Count, Card, EmptyState, Hint, SearchField, Tabs, TabList, Tab, Tile } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { collectionPage, collectionParams } from "./core/collection";
import { gridClass, metaClass, noticeClass, scrollClass, toolbarClass, whoClass } from "./classes";
import Cover from "./cover";
import { ResultsSkeleton } from "./results-skeleton";

export type CollectionLinkProps = { children: ReactNode; className: string; href: string };
type Props = {
  Link: ComponentType<CollectionLinkProps>; accountSlot?: ReactNode;
  apiUrl: string; token: string; loginUrl: string; homeHref: string;
  params: URLSearchParams; setParams(next: URLSearchParams, replace: boolean): void;
  t(text: string, values?: Record<string, string | number>): string;
};

/* On a phone it takes two rows: the name and the account, then the search. */
const barClass = cn(
  "app-head lib-collection-bar relative z-(--layer-header) flex min-h-11 flex-none items-center gap-2 border-b border-border bg-(--glass) pe-3 ps-4 [backdrop-filter:var(--blur)]",
  "max-sm:flex-wrap max-sm:px-3 max-sm:py-1.5",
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

function Notice({ state, t, loginUrl }: Pick<Props, "t" | "loginUrl"> & { state: CollectionReader["state"] }) {
  const login = state === "login";
  const title = login ? t("Sign in to view this collection") : state === "empty" ? t("No accessible documents") : t("Collection link disabled");
  return <div className={cn(scrollClass, "grid place-items-center")}><EmptyState icon={<Link2 />} title={title} heading="h1"
    actions={login ? <ButtonLink href={loginUrl} variant="primary">{t("Sign in")}</ButtonLink> : undefined}>
    {state === "unavailable" ? t("Contact the sharer for a new way to access these documents.") : t("Documents in this collection use their own access permissions.")}
  </EmptyState></div>;
}

function Documents({ items, Link, token, t }: Pick<Props, "Link" | "token" | "t"> & Pick<CollectionReader, "items">) {
  if (!items.length) return <EmptyState heading="h2" title={t("No documents match.")} icon={<Search />} />;
  return <div className={gridClass}>{items.map(({ slug, tenantName, title, comments, updatedAt }) => {
    const date = new Date(updatedAt);
    const href = "/s/" + encodeURIComponent(slug) + "?collection=" + encodeURIComponent(token);
    const Icon = comments ? MessageSquare : Eye;
    return <div className="min-w-0" key={slug}><Card title={title} renderLink={props => <Link {...props} href={href} />}
      cover={<Cover site={{ title, kind: "single" }} />} meta={<span className={metaClass}>
        <span className={whoClass}>{tenantName && tenantName + " · "}<time dateTime={date.toISOString()}>{date.toLocaleDateString()}</time></span>
        <span className="ms-auto inline-flex flex-none items-center gap-1 whitespace-nowrap [&>svg]:size-3.5"><Icon aria-hidden="true" />{t(comments ? "Can comment" : "Can view")}</span>
      </span>} /></div>;
  })}</div>;
}

export function CollectionView({ Link, params: address, setParams: setAddress, homeHref, apiUrl, accountSlot, loginUrl, t, token }: Props) {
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
  const search = t("Search this collection");
  const name = data?.name === "My entire collection" ? t("My entire collection") : data?.name;
  function body() {
    if (result === "error") return <div className={noticeClass}><Banner tone="danger" announce="assertive" title={t("Could not load this collection.")}
      actions={<Button size="sm" onClick={reload}>{t("Try again")}</Button>} /></div>;
    if (!result) return <><div aria-hidden="true" className={toolbarClass} /><div className={scrollClass}><ResultsSkeleton count={8} /></div></>;
    if (!data) return <Notice state={result.state} loginUrl={loginUrl} t={t} />;
    return <>
      <div className={toolbarClass}>
        {available && <Tabs className="flex-none" value={selected.id || "all"} onValueChange={value => setParams(collectionParams(params, value === "all" ? "" : String(value), query), false)}>
          <TabList aria-label={t("Folders")}>{tabs.map(({ id, name, count }) =>
            <Tab value={id || "all"} key={id || "all"}>{name}<Count>{count}</Count></Tab>)}</TabList>
        </Tabs>}
        <span className="flex-1" />
        {query && <span className="whitespace-nowrap"><Count role="status">{t("{n} matching documents", { n: shown.length })}</Count></span>}
        <Hint className="whitespace-nowrap max-lg:hidden">{t("Only documents you can access are shown.")}</Hint>
      </div>
      <section aria-label={selected.name} className={scrollClass}><Documents items={shown} Link={Link} t={t} token={token} /></section>
    </>;
  }
  return <div className="lib-collection flex h-dvh flex-col bg-background text-foreground">
    <header className={barClass}>
      <Link href={homeHref} className="app-brand inline-flex items-center text-foreground no-underline"><Tile label={t("{siteName} home", { siteName })} /></Link>
      <div className="app-title flex min-w-0 items-center gap-1.5 max-sm:flex-1 max-sm:overflow-hidden max-sm:[&>.ds-count]:min-w-0 max-sm:[&>.ds-count]:flex-1 max-sm:[&>.ds-count]:truncate">
        <span className="text-sm whitespace-nowrap text-muted-foreground max-sm:hidden">{t("Collection")}</span><span aria-hidden="true" className="text-sm text-(--color-text-disabled) max-sm:hidden">/</span>
        <h1 className="app-heading m-0 truncate text-base font-medium sm:text-sm">{name ?? "…"}</h1>
        {data && <Count>{data.owner ? data.owner + " · " : ""}{t("{n} accessible documents", { n: data.items.length })}</Count>}
      </div>
      <span className="flex-1 max-sm:hidden" />
      {data && <div className="w-55 flex-none max-sm:order-1 max-sm:w-full"><SearchField className="h-8 min-h-0 sm:h-7 sm:min-h-0" value={query} aria-label={search} placeholder={search}
        onChange={e => setParams(collectionParams(params, selected.id, e.target.value), true)} /></div>}
      {accountSlot}
    </header>
    <main tabIndex={-1} className="flex min-h-0 flex-1 flex-col focus-visible:outline-none" id="main">{body()}</main>
  </div>;
}
