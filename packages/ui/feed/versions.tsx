import { useRef, useState } from "react";
import { ChevronDown, BadgeCheck } from "lucide-react";
import { Button, Menu, MenuItem, MenuLinkItem, Dialog } from "../design";
import { cn } from "../cn";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";
import { officialLinkClass } from "./artifact-status";
import { errorClass } from "./classes";
import { officialLink } from "./core/links";
import type { SiteAnchor, CardSite } from "./model";

type Row = { number: number; id: string; official: boolean; current: boolean };
type Versions = { canManage: boolean; officialRevision: number; officialVersionId: string | null; versions: Row[] };
type Choice = { target: Row | null; revision: number; previous?: number | null };
type Props = {
  site: Pick<CardSite, "slug" | "title" | "officialVersionNumber" | "officialVersionId" | "versionCount">;
  SiteLink: SiteAnchor; request: typeof fetch; canManage: boolean; token?: string; onMutated?(): void;
};

const menuNote = cn(smallText, "m-0 p-2 text-muted-foreground");

function useVersions({ request, site, token, onMutated }: Props) {
  const { t } = useUi();
  const [loaded, setLoaded] = useState<{ data: Versions; feed?: Props["site"] }>();
  const data = loaded?.data;
  function show(data?: Versions) {
    setLoaded(data && { data, feed: site });
  }
  // A new feed summary supersedes the button text. Keep the open menu and its revision together.
  if (loaded?.feed && (loaded.feed.officialVersionId !== site.officialVersionId || loaded.feed.versionCount !== site.versionCount)) {
    setLoaded({ data: loaded.data });
  }
  const [choice, choose] = useState<Choice>();
  const [phase, setPhase] = useState<"idle" | "loading" | "saving">("idle");
  const [error, report] = useState("");
  const latest = useRef(0);
  const endpoint = "/api/v1/artifacts/" + site.slug + "/official";
  const headers: Record<string, string> = token ? { "x-edit-token": token } : {};
  const official = data?.versions.find(row => row.official)?.number;
  const number = loaded?.feed ? official : site.officialVersionNumber;
  const count = loaded?.feed ? loaded.data.versions.length : site.versionCount;
  async function load() {
    const turn = ++latest.current;
    setPhase("loading");
    report("");
    let versions: Versions | undefined;
    try {
      const result = await request(endpoint, { headers, cache: "no-store" });
      if (result.ok) versions = await result.json();
    } catch { /* Reported below, like a refusal. */ }
    // The menu may have been closed and opened again since.
    if (turn !== latest.current) return;
    show(versions);
    if (!versions) report(t("Could not load versions. Try again."));
    setPhase("idle");
  }
  async function save() {
    if (!choice || !data) return;
    setPhase("saving");
    report("");
    const failure = t("Could not change the official version");
    try {
      const reply = await request(endpoint, {
        headers: { ...headers, "content-type": "application/json" }, method: choice.target ? "PUT" : "DELETE",
        body: JSON.stringify({ versionId: choice.target?.id, expectedRevision: choice.revision }),
      });
      if (!reply.ok) {
        choose(undefined);
        await load();
        report(reply.status === 409 ? t("The official version changed. Choose again.") : failure);
        return;
      }
      const { officialVersionId, officialRevision } = await reply.json();
      const versions = data.versions.map(row => ({ ...row, official: officialVersionId === row.id }));
      show({ ...data, versions, officialVersionId, officialRevision });
      choose(undefined);
      onMutated?.();
    } catch { choose(undefined); report(failure); }
    finally { setPhase("idle"); }
  }
  function pick(target: Row | null) {
    if (data?.canManage) choose({ target, revision: data.officialRevision, previous: official });
  }
  return { data, number, count, choice, save, pick, load, error, loading: phase === "loading", busy: phase === "saving", close: () => choose(undefined) };
}

export default function VersionCell(props: Props) {
  const { site, SiteLink, canManage } = props;
  const { t } = useUi();
  const { data, number, count, choice, save, pick, load, error, loading, busy, close } = useVersions(props);
  const button = useRef<HTMLButtonElement>(null);
  const href = (id: string) => officialLink(site.slug, id);
  const label = number == null ? t("No official version") : t("Official v{n}", { n: number });
  function choices() {
    if (loading) return <p role="status" className={menuNote}>{t("Loading…")}</p>;
    if (!data) return <MenuItem closeOnClick={false} onClick={load} label={t("Retry")} />;
    const link = data.officialVersionId && href(data.officialVersionId);
    return <>
      {link && <MenuLinkItem href={link} render={<SiteLink slug={site.slug} href={link} />} label={t("View official version")} />}
      {!data.canManage ? <p className={menuNote}>{t("Only site managers can change the official version.")}</p> : <>
        {data.versions.map(row => <MenuItem key={row.id} disabled={row.official} onClick={() => pick(row)}
          label={t("Version {n}", { n: row.number })}
          description={[row.current && t("Latest version"), row.official && t("Official version")].filter(Boolean).join(" · ") || undefined} />)}
        {link && <MenuItem onClick={() => pick(null)} label={t("Remove official designation")} />}
      </>}
    </>;
  }
  const trigger = <Button ref={button} disabled={busy} variant="ghost" className="lib-version-pick -ms-2 [&>svg]:size-3.5" size="xs"
    aria-label={t("Choose official version for {title}", { title: site.title })}>{label}<ChevronDown aria-hidden="true" /></Button>;
  const current = site.officialVersionId ? <SiteLink className={officialLinkClass} slug={site.slug} href={href(site.officialVersionId)}>
    <BadgeCheck aria-hidden="true" />{label}</SiteLink> : <span className="text-(--color-text-secondary)">{label}</span>;
  return <div className="lib-versions flex flex-wrap items-center gap-x-2 gap-y-1">
    {canManage ? <Menu trigger={trigger} onOpenChange={open => { if (open) void load(); }}>{choices()}</Menu> : current}
    {count != null && <small className={cn(smallText, "text-muted-foreground")}>{count === 1 ? t("1 version total") : t("{n} versions total", { n: count })}</small>}
    {error && <small role="alert" className={errorClass}>{error}</small>}
    <Dialog finalFocus={button} open={!!choice} onOpenChange={open => { if (!open && !busy) close(); }}
      title={choice?.target ? t("Set v{n} as official?", { n: choice.target.number }) : t("Remove official designation?")}
      description={choice?.target && choice.previous != null
        ? t("This replaces official v{n}. All version content and the latest version stay unchanged.", { n: choice.previous })
        : t("All version content and the latest version stay unchanged.")}
      footer={<><Button onClick={close} disabled={busy}>{t("Cancel")}</Button>
        <Button disabled={busy} onClick={save} variant="primary">{t(busy ? "Saving…" : "Confirm")}</Button></>} />
  </div>;
}
