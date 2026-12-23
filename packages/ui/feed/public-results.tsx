import type { ReactNode } from "react";
import { DIRECTORY_PAGE_SIZE } from "@reslope/contracts/directory";
import { countText } from "@reslope/contracts/i18n";
import { Globe } from "lucide-react";
import { SearchField, Button, EmptyState, Count, Select } from "../design";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { SortChoices } from "./controls";
import { gridClass, scrollClass, toolbarClass } from "./classes";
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
    <div className={cn(toolbarClass, "max-sm:flex-wrap max-sm:py-1.5")}>
      <div className="min-w-0 max-w-90 flex-1 max-sm:max-w-none max-sm:basis-full"><SearchField value={q} placeholder={search} aria-label={search} className="h-8 min-h-0 sm:h-7 sm:min-h-0"
        onChange={event => onSearch(event.target.value)} /></div>
      <Select value={props.sort} aria-label={t("Sort")} className="h-8 min-h-0 w-[178px] flex-none sm:h-7 sm:min-h-0 sm:w-[170px]" onChange={event => onSort(event.target.value)}><SortChoices /></Select>
      <span className="flex-1" />
      <span className="whitespace-nowrap"><Count aria-live="polite" data-result-count={total}>{countText(t, total, "{n} site", "{n} sites")}</Count></span>
    </div>
    <div className={scrollClass}>
      {props.empty ? blank : <div className={gridClass} aria-busy={pending} key={props.resultKey}>{props.children}</div>}
      {props.paged !== false && pages > 1 && <Pager pages={pages} page={page} key={page} onPage={props.onPage} pending={pending} />}
    </div>
  </>;
}
