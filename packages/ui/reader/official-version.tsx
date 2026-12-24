import type { AnchorHTMLAttributes, ComponentType } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../cn";
import { ButtonLink, Chip } from "../design";
import MoreMenu from "../more-menu";
import { useUi } from "../runtime";
import { useSiteData } from "./site-data";

type Official = {
  versions: { id: string; number: number; current: boolean; official: boolean }[];
  currentVersionId: string | null;
};
/* Over a white artifact the dark glass is as light as the usual hover fill. */
const rowClass = "reader-menu-action dark:hover:bg-(--color-bg-active)";
const optionTag = "text-2xs/4 font-medium text-(--color-text-secondary)";
export default function OfficialVersion({ slug, versionId, share, collection, Link }: {
  slug: string;
  versionId?: string;
  share?: string;
  collection?: string;
  Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
}) {
  const { t, request } = useUi();
  const { data } = useSiteData<Official>(request, `/api/v1/artifacts/${slug}/official`, "", { share, live: true });
  const viewed = data?.versions.find(version => version.id === (versionId ?? data.currentVersionId));
  if (!data || !viewed) return null;

  const official = data.versions.find(version => version.official);
  const href = (id: string) => (share ? `/v/${encodeURIComponent(share)}` : `/s/${encodeURIComponent(slug)}`) +
    "?" + new URLSearchParams({ version: id, ...(collection && { collection }) });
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
    </MoreMenu>
    {official && !viewed.official && <Link className="official-version-link text-(--color-text-secondary) underline underline-offset-3 hover:text-foreground" href={href(official.id)}>{t("Official v{n}", { n: official.number })}</Link>}
  </div>;
}
