import { Loader2, ShieldCheck } from "lucide-react";
import { Banner } from "../design";
import { useUi } from "../runtime";
import ReaderDrawer from "./drawer";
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
  const { data, error } = useSiteData<Activity>(request, `/api/sites/${encodeURIComponent(slug)}/admin-activity`, t("Failed to load"));
  return <>
    <p className="reader-drawer-note">{t("Administrators of this server can open any site to handle a report. Every such opening, and every take-down or restore, is recorded here for you.")}</p>
    {!data && !error && <p className="reader-drawer-note"><Loader2 size={14} className="spin" /> {t("Loading…")}</p>}
    {error && <Banner tone="danger" announce="assertive">{error.message}</Banner>}
    {data?.entries.length === 0 && <p className="reader-drawer-note">{t("No administrator has touched this site.")}</p>}
    {Boolean(data?.entries.length) && <ol className="admin-activity">
      {data!.entries.map(entry => <li key={entry.id} className={`admin-activity-row is-${entry.action.replace(/[._]/g, "-")}`}>
        <b>{t(LABEL[entry.action] ?? entry.action)}</b>
        <span>{new Date(entry.at).toLocaleString(locale + "-US", { dateStyle: "medium", timeStyle: "short" })}</span>
        {entry.reason && entry.action !== "site.view" && <em>{entry.reason}</em>}
      </li>)}
    </ol>}
    {data?.truncated && <p className="reader-drawer-note">{t("Showing the latest {n} entries; older ones are not listed.", { n: String(data.limit) })}</p>}
  </>;
}
