import type { ReactNode } from "react";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { viewClass, whoClass } from "./classes";
import type { FeedView } from "./controls";

/** The one arrangement of artifacts, collections and templates. A table names its columns, the second one after what is in it. */
export function FeedList({ view, second, dated = true, children }: { view: FeedView; second?: string; dated?: boolean; children: ReactNode }) {
  const { t } = useUi();
  return <div className={viewClass[view]}>
    {view === "table" && <div aria-hidden="true" className="lib-columns grid grid-cols-[4rem_minmax(0,1fr)_minmax(0,24rem)_2rem] gap-x-3.5 px-2 pb-1.5 text-xs/4 text-muted-foreground max-sm:hidden">
      <span className="col-span-2">{t("Name")}</span>
      <span className="grid grid-cols-[minmax(0,1fr)_7rem_5rem] ps-5.5"><span>{second ?? t("Owner")}</span>{dated && <span>{t("Updated")}</span>}</span>
    </div>}
    {children}
  </div>;
}

/** Under a title: who, when, and a word that matters. In a table each has its column. */
export function Caption({ view, icon, who, when, short = when, children }: { view?: FeedView; icon: ReactNode; who: ReactNode; when?: ReactNode; /** For a phone. */ short?: ReactNode; children?: ReactNode }) {
  const table = view === "table";
  return <>
    {icon}
    <span suppressHydrationWarning className={cn("lib-line", whoClass, table && (when ? "sm:grid sm:flex-1 sm:grid-cols-[minmax(0,1fr)_7rem]" : "sm:flex-1"))}>
      <span className={cn(table && "sm:truncate")}>{who}</span>
      {when && <><span className={cn(table && "sm:hidden")}>{" · "}</span><span suppressHydrationWarning><span className="max-sm:hidden">{when}</span><span className="sm:hidden">{short}</span></span></>}
    </span>
    <span className={cn("lib-words", "contents", table && when && "sm:flex sm:w-20 sm:flex-none sm:justify-end sm:gap-1.5")}>{children}</span>
  </>;
}
