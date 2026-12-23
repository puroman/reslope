import { Button, ButtonLink, Checkbox, SearchField, Tab, TabList, TabPanel, Tabs } from "@reslope/ui/design";
import { ArtifactStatusChip, artifactReferenceHref } from "@reslope/ui/feed/artifact-status";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, FileText } from "lucide-react";
import { useUi } from "@reslope/ui/runtime";
import type { ExplorePage } from "@reslope/contracts/directory";

export function ReaderLibrary({ slug, signedIn, query, search, back }: {
  slug: string; signedIn: boolean; query: string; search: (value: string) => void; back: () => void;
}) {
  const { t, request, path } = useUi();
  const [source, setSource] = useState(signedIn ? "feed" : "explore");
  const [retry, setRetry] = useState(0);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [includeRetired, setIncludeRetired] = useState(false);
  const params = "?" + new URLSearchParams({ q: query, ...(includeDrafts && { include_drafts: "1" }), ...(includeRetired && { include_retired: "1" }) });
  const url = "/api/v1/" + source + params;
  const [result, setResult] = useState<{url:string; page?: ExplorePage}>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await request(url, {signal:controller.signal, cache:"no-store"});
        if (!response.ok) throw new Error();
        const page = await response.json();
        if (!controller.signal.aborted) setResult({url, page});
      } catch {
        if (!controller.signal.aborted) setResult({url});
      }
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [request, url, retry]);
  const results = <div className="grid gap-2 p-1">
    <SearchField aria-label={t("Search artifacts")} placeholder={t("Search artifacts")}
      value={query} onChange={e => search(e.target.value)} />
    <label className="flex cursor-pointer items-center gap-2"><Checkbox checked={includeDrafts} onChange={event => setIncludeDrafts(event.target.checked)} /> {t("Include drafts")}</label>
    {!query.trim() && <label className="flex cursor-pointer items-center gap-2"><Checkbox checked={includeRetired} onChange={event => setIncludeRetired(event.target.checked)} /> {t("Include retired")}</label>}
    {result?.url !== url ? <div role="status">{t("Loading…")}</div> :
      !result.page ? <Button variant="ghost" onClick={() => { setResult(undefined); setRetry(n => n + 1); }}>{t("Failed to load")} · {t("Retry")}</Button> :
      result.page.sites.length ? <div className="grid">{result.page.sites.map(site =>
        <ButtonLink variant="menu" className="reader-menu-action" key={site.slug}
          href={path(artifactReferenceHref(site.slug, site.status))} aria-current={site.slug === slug || undefined}>
          {site.slug === slug ? <Check /> : <FileText />}{site.title}<ArtifactStatusChip status={site.status} />
        </ButtonLink>)}</div> : <>
          <div role="status">{t(query ? "No matching artifacts" : "No artifacts yet")}</div>
          {query && <Button variant="ghost" onClick={() => search("")}>{t("Clear search")}</Button>}
        </>}
    <ButtonLink variant="menu" className="reader-menu-action" href={path((source === "feed" ? "/" : "/explore") + params)}>{t("View all")}</ButtonLink>
  </div>;
  return <>
    <Button variant="ghost" size="sm" onClick={back} aria-label={t("Back")}><ArrowLeft />{t("Library")}</Button>
    {signedIn ? <Tabs value={source} onValueChange={setSource}>
      <TabList aria-label={t("Library")}>
        <Tab value="feed">{t("Workspace")}</Tab>
        <Tab value="explore">{t("Explore")}</Tab>
      </TabList>
      <TabPanel value={source}>{results}</TabPanel>
    </Tabs> : results}
  </>;
}
