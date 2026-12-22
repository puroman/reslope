import type { ReactNode } from "react";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { countText } from "@reslope/contracts/i18n";
import { Globe } from "lucide-react";
import { SearchField, Button, EmptyState, Count, Select } from "../design";
import { useUi } from "../runtime";
import { SortChoices } from "./controls";
import { Pager } from "./pager";

type Results = {
  children: ReactNode; resultKey: string; pending: boolean; empty: boolean;
  total: number; page: number; pageSize?: number; paged?: boolean; q: string; sort: string;
  onPage(index: number): void; onSearch(term: string): void; onSort(order: string): void;
};

export function ExploreResults(props: Results) {
  const { t } = useUi();
  const { total, page, pending, q, onSearch, onSort } = props;
  const term = q.trim().toLowerCase();
  const search = t("Search site titles");
  const pages = Math.ceil(total / (props.pageSize ?? DIRECTORY_PAGE_SIZE));
  const blank = term
    ? <EmptyState heading="h3" icon={<Globe />} title={t("No site matches “{q}”", { q: term })}
        actions={<Button onClick={() => onSearch("")}>{t("Clear the search")}</Button>} />
    : <EmptyState heading="h3" icon={<Globe />} title={t("Nothing public yet")}>{t("Public sites appear here as soon as someone publishes one.")}</EmptyState>;
  return <>
    <div className="app-toolbar">
      <div className="lib-search"><SearchField value={q} placeholder={search} aria-label={search} className="lib-field-sm"
        onChange={event => onSearch(event.target.value)} /></div>
      <Select value={props.sort} aria-label={t("Sort")} className="lib-field-sm lib-sort" onChange={event => onSort(event.target.value)}><SortChoices /></Select>
      <span className="app-spacer" />
      <Count aria-live="polite" data-result-count={total}>{countText(t, total, "{n} site", "{n} sites")}</Count>
    </div>
    <div className="app-scroll">
      {props.empty ? blank : <div className="lib-grid" aria-busy={pending} key={props.resultKey}>{props.children}</div>}
      {props.paged !== false && pages > 1 && <Pager pages={pages} page={page} key={page} onPage={props.onPage} pending={pending} />}
    </div>
  </>;
}
