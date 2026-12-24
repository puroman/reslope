import { Loader2, ShieldCheck } from "lucide-react";
import { cn } from "../cn";
import { Banner } from "../design";
import { useUi } from "../runtime";
import ReaderDrawer, { drawerNote } from "./drawer";
import { useSiteData } from "./site-data";

type Activity = { entries: { id: string; action: string; at: number; reason: string | null }[]; truncated?: boolean; limit?: number };

const LABEL: Record<string, string> = {
  "site.view": "An administrator opened this site",
  "site.take_down": "Taken down by an administrator",
  "site.restore": "Restored by an administrator",
  "site.delete": "Deleted by an administrator",
  "site.undelete": "Deleted site restored by an administrator",
};

export default function AdminActivity({ slug }: { slug: string }) {
  const { t } = useUi();
  return <ReaderDrawer icon={<ShieldCheck size={14} aria-hidden="true" />} label={t("Administrator activity")}
    hint={t("Every administrator action on this site, including each time one opened it while it was not public")}>
    {() => <Entries slug={slug} />}
  </ReaderDrawer>;
}

function Entries({ slug }: { slug: string }) {
  const { t, locale, request } = useUi();
  const { data, error } = useSiteData<Activity>(request, `/api/v1/artifacts/${encodeURIComponent(slug)}/admin-activity`, t("Failed to load"));
  return <>
    <p className={drawerNote}>{t("Administrators of this server can open any site to handle a report. Every such opening, and every take-down or restore, is recorded here for you.")}</p>
    {!data && !error && <p className={drawerNote}><Loader2 size={14} className="spin" /> {t("Loading…")}</p>}
    {error && <Banner tone="danger" announce="assertive">{error.message}</Banner>}
    {data?.entries.length === 0 && <p className={drawerNote}>{t("No administrator has touched this site.")}</p>}
    {Boolean(data?.entries.length) && <ol className="m-0 flex list-none flex-col gap-2 p-0">
      {data!.entries.map(entry => <li key={entry.id} className={cn("admin-activity-row grid gap-1 rounded-xl border border-border bg-card px-4 py-3",
        ["site.take_down", "site.delete"].includes(entry.action) && "border-s-3 border-s-destructive")}>
        <b className="font-semibold">{t(LABEL[entry.action] ?? entry.action)}</b>
        <span className="text-[13px]/[18px] text-(--color-text-secondary) tabular-nums sm:text-xs/4">{new Date(entry.at).toLocaleString(locale + "-US", { dateStyle: "medium", timeStyle: "short" })}</span>
        {entry.reason && entry.action !== "site.view" && <em className="text-(--color-text-secondary) not-italic">{entry.reason}</em>}
      </li>)}
    </ol>}
    {data?.truncated && <p className={drawerNote}>{t("Showing the latest {n} entries; older ones are not listed.", { n: String(data.limit) })}</p>}
  </>;
}
