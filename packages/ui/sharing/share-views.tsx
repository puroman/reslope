import { Info, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../design";
import { smallText } from "../design/control-classes";
import { overlaySurface } from "../design/overlay";
import { relTime } from "../rel-time";
import { cn } from "../cn";
import { useUi } from "../runtime";
import { errorText, hint, list, small, stack } from "./classes";
import { viaLabel, viewerLabel, type ShareListItem, type ShareViewRow } from "./share-model";
import { failureText, sharingRequest } from "./sharing-request";

type Visits = { views: ShareViewRow[]; summary: { windowMs: number; opens: number; uniqueViewers: number; lastViewedAt: number | null } };

function Exclusion() {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  return <span className="relative">
    <Button variant="ghost" size="sm" iconOnly aria-label={t("About external visit data")} aria-expanded={open} aria-describedby={open ? "share-views-exclusion" : undefined} onClick={() => setOpen(!open)}
      onKeyDown={event => { if (open && event.key === "Escape") { event.stopPropagation(); setOpen(false); } }}><Info size={16} aria-hidden="true" /></Button>
    {open && <span id="share-views-exclusion" className={cn(overlaySurface, smallText, "absolute end-0 top-full z-(--layer-tooltip) mt-1 w-50 rounded-lg p-2")} role="tooltip">{t("External visit data does not include opens by you and your collaborators")}</span>}
  </span>;
}

/** Who opened an artifact, through which link. The names of links need a permission that not every reader of the history has. */
export default function ShareViews({ slug, managedRequest }: { slug: string; managedRequest?: typeof fetch }) {
  const { t, locale, request: ownRequest } = useUi();
  const request = managedRequest ?? ownRequest;
  const [visits, setVisits] = useState<(Visits & { shares: ShareListItem[]; now: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    const read = <T,>(part: string) => sharingRequest<T>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/${part}`, { signal });
    Promise.all([read<Visits>("views"), read<{ shares: ShareListItem[] }>("shares").catch(() => ({ shares: [] }))]).then(([{ views, summary }, { shares }]) => {
      if (!signal.aborted) setVisits({ summary, shares, views: [...views].sort((a, b) => b.viewedAt - a.viewedAt), now: Date.now() });
    }, failure => { if (!signal.aborted) setError(failureText(failure)); });
    return () => controller.abort();
  }, [request, slug]);
  const ago = (time: number) => relTime(time, t, locale, visits?.now);
  return <div className={cn("share-views gap-3 wrap-anywhere", stack)}>
    <p className={hint}>{t("See external visits across share links and the site address.")}</p>
    <div className={cn(stack, "gap-3")}>
      {error ? <p className={errorText} role="alert">{t(error)}</p>
        : !visits && <p className={cn(hint, "flex items-center gap-2")} role="status"><Loader2 size={14} className="spin" aria-hidden="true" />{t("Loading…")}</p>}
      {visits && <>
        <p className="m-0 tabular-nums">
          <span className="flex items-center gap-1">
            {t("External opens in the last {days} days:", { days: Math.round(visits.summary.windowMs / 86_400_000) })}
            <Exclusion />
          </span>
          <b>{visits.summary.opens}</b> {t("opens")} · <b>{visits.summary.uniqueViewers}</b> {t("visitors")}
          {visits.summary.lastViewedAt !== null && <> · {t("last {when}", { when: ago(visits.summary.lastViewedAt) })}</>}
        </p>
        {visits.views.length === 0 ? <p className={hint}>{t("Nobody has opened it yet — via a share link or the site address.")}</p> : <>
          <p className={hint}>{t("History includes your own and collaborators’ opens. Latest 200 records.")}</p>
          <ul className={cn("share-view-list", list, "gap-0")}>{visits.views.map((visit, index) => <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 border-b border-border py-2 last:border-b-0">
            <span className="min-w-0 truncate">{viewerLabel(visit, t)}</span>
            <span className={small}>{ago(visit.viewedAt)}</span>
            <span className={cn(small, "col-span-full")}>{visit.shareId ? t("via \"{share}\"", { share: viaLabel(visit.shareId, visits.shares, t) }) : t("Opened directly")}</span>
          </li>)}</ul>
        </>}
      </>}
    </div>
  </div>;
}
