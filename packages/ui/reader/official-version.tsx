import { useState, type AnchorHTMLAttributes, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { BadgeCheck, Check, ChevronDown } from "lucide-react";
import ConfirmDialog from "../confirm-dialog";
import { cn } from "../cn";
import { Button, ButtonLink, Chip, Pressable } from "../design";
import MoreMenu from "../more-menu";
import { useUi } from "../runtime";
import { changeOfficial, refused, useSiteData } from "./site-data";

type Official = {
  versions: { id: string; number: number; current: boolean; official: boolean }[];
  currentVersionId: string | null;
  officialRevision?: number;
  canManage: boolean;
};
/* Over a white artifact the dark glass is as light as the usual hover fill. */
const rowClass = "reader-menu-action dark:hover:bg-(--color-bg-active)";
const optionTag = "text-2xs/4 font-medium text-(--color-text-secondary)";
const feedbackClass = cn("official-feedback fixed bottom-6 left-1/2 z-(--layer-toast) flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3",
  "rounded-xl border border-border bg-card px-4 py-3 text-base/6 text-foreground shadow-(--shadow-md) sm:text-sm/5");

type Change = { id?: string; number: number; revision: number; replaces?: number };

export default function OfficialVersion({ slug, versionId, share, collection, Link }: {
  slug: string;
  versionId?: string;
  share?: string;
  collection?: string;
  Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
}) {
  const { t, request } = useUi();
  const { data, error } = useSiteData<Official>(request, `/api/v1/artifacts/${slug}/official`, "", { share, live: info => info.canManage });
  const [change, setChange] = useState<Change>();
  const [message, setMessage] = useState("");
  if (refused(error) && (change || message)) { setChange(undefined); setMessage(""); }
  const viewed = data?.versions.find(version => version.id === (versionId ?? data.currentVersionId));
  if (!data || !viewed) return null;

  const official = data.versions.find(version => version.official), revision = data.officialRevision;
  const href = (id: string) => (share ? `/v/${encodeURIComponent(share)}` : `/s/${encodeURIComponent(slug)}`) +
    "?" + new URLSearchParams({ version: id, ...(collection && { collection }) });
  async function apply({ id, revision }: Change) {
    try {
      await changeOfficial(request, slug, id, revision, { failure: t("Could not change the official version"), conflict: t("The official version changed. Choose again.") });
      setMessage(t(id ? "Official version updated. The latest version is unchanged." : "Official designation removed. Content is unchanged."));
    } catch (failure) { setMessage((failure as Error).message); }
  }
  const status = t(viewed.official ? "Official version" : viewed.current ? "Latest version" : "Historical version");
  return <div className="official-bar inline-flex flex-none items-center gap-2 text-[13px]/[18px] font-medium whitespace-nowrap sm:text-xs/4">
    <MoreMenu catalogue iconOnly label={`${t("Version actions")}: v${viewed.number} · ${status}`} buttonClassName={viewed.official ? "official-version-trigger is-official" : "official-version-trigger"}
      buttonContent={<><span className="tabular-nums">v{viewed.number}</span><span aria-hidden="true">·</span><span>{status}</span><ChevronDown size={14} aria-hidden="true" /></>}>
      <div className="official-version-options max-h-[min(360px,50vh)] overflow-y-auto">
        {data.versions.map(version => <ButtonLink component={Link} key={version.id} role="menuitem" variant="menu" className={cn(rowClass, "official-version-option min-w-0 aria-[current=page]:bg-accent dark:aria-[current=page]:bg-(--color-bg-active)")}
          href={href(version.id)} aria-current={version === viewed ? "page" : undefined}>
          <span className="inline-flex items-center gap-1.5 tabular-nums [&>svg:not([data-version-check])]:invisible"><Check size={14} aria-hidden="true" data-version-check={version === viewed || undefined} />v{version.number}</span>
          <span className="ms-auto inline-flex items-center gap-1.5 ps-6">
            {version.current && <small className={optionTag}>{t("Latest version")}</small>}
            {version.official && <Chip className="bg-(--color-accent-subtle) text-foreground">{t("Official version")}</Chip>}
            {version === viewed && <small className={optionTag}>{t("Currently viewing")}</small>}
          </span>
        </ButtonLink>)}
      </div>
      <div className="border-t border-border px-3 py-2 text-[13px]/[18px] text-(--color-text-secondary) sm:text-xs/4">{data.versions.length === 1 ? t("1 version total") : t("{n} versions total", { n: data.versions.length })}</div>
      {data.canManage && revision !== undefined && <Button role="menuitem" variant="menu" className={cn(rowClass, "official-designate")}
        onClick={() => setChange({ id: viewed.official ? undefined : viewed.id, number: viewed.number, revision, replaces: official?.number })}>
        <BadgeCheck size={16} aria-hidden="true" />{t(viewed.official ? "Remove official designation" : "Set this version as official")}</Button>}
    </MoreMenu>
    {official && !viewed.official && <Link className="official-version-link text-(--color-text-secondary) underline underline-offset-3 hover:text-foreground" href={href(official.id)}>{t("Official v{n}", { n: official.number })}</Link>}
    {message && createPortal(<span className={feedbackClass} role="status">{message}<Pressable className="[font:var(--type-title-2)]" aria-label={t("Close")} onClick={() => setMessage("")}>×</Pressable></span>, document.body)}
    {change && <ConfirmDialog title={change.id ? t("Set v{n} as official?", { n: change.number }) : t("Remove official designation?")}
      body={change.id && change.replaces !== undefined
        ? t("This replaces official v{n}. All version content and the latest version stay unchanged.", { n: change.replaces }) : t("All version content and the latest version stay unchanged.")}
      confirmLabel={t("Confirm")} onConfirm={() => apply(change)} onClose={() => setChange(undefined)} />}
  </div>;
}
