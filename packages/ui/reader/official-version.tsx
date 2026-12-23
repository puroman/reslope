import { useState, type AnchorHTMLAttributes, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import ConfirmDialog from "../confirm-dialog";
import { Button, ButtonLink, Pressable } from "../design";
import MoreMenu from "../more-menu";
import { useUi } from "../runtime";
import { changeOfficial, refused, useSiteData } from "./site-data";

type Official = {
  versions: { id: string; number: number; current: boolean; official: boolean }[];
  currentVersionId: string | null;
  officialRevision?: number;
  canManage: boolean;
};
type Change = { id?: string; number: number; revision: number; replaces?: number };

export default function OfficialVersion({ slug, versionId, share, collection, Link }: {
  slug: string;
  versionId?: string;
  share?: string;
  collection?: string;
  Link: ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>;
}) {
  const { t, request } = useUi();
  const { data, error } = useSiteData<Official>(request, `/api/sites/${slug}/official`, "", { share, live: info => info.canManage });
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
  return <div className="official-bar">
    <MoreMenu catalogue iconOnly label={`${t("Version actions")}: v${viewed.number} · ${status}`} buttonClassName={viewed.official ? "official-version-trigger is-official" : "official-version-trigger"}
      buttonContent={<><span className="official-version-number">v{viewed.number}</span><span aria-hidden="true">·</span><span>{status}</span><ChevronDown size={14} aria-hidden="true" /></>}>
      <div className="official-version-options">
        {data.versions.map(version => <ButtonLink component={Link} key={version.id} role="menuitem" variant="menu" className="reader-menu-action official-version-option"
          href={href(version.id)} aria-current={version === viewed ? "page" : undefined}>
          <span className="official-option-number"><Check size={14} aria-hidden="true" data-version-check={version === viewed || undefined} />v{version.number}</span>
          <span className="official-option-tags">
            {version.current && <small>{t("Latest version")}</small>}
            {version.official && <small className="official-pill">{t("Official version")}</small>}
            {version === viewed && <small>{t("Currently viewing")}</small>}
          </span>
        </ButtonLink>)}
      </div>
      <div className="official-menu-footer">{data.versions.length === 1 ? t("1 version total") : t("{n} versions total", { n: data.versions.length })}</div>
      {data.canManage && revision !== undefined && <Button role="menuitem" variant="menu" className="reader-menu-action official-designate"
        onClick={() => setChange({ id: viewed.official ? undefined : viewed.id, number: viewed.number, revision, replaces: official?.number })}>
        {t(viewed.official ? "Remove official designation" : "Set this version as official")}</Button>}
    </MoreMenu>
    {official && !viewed.official && <Link className="official-version-link" href={href(official.id)}>{t("Official v{n}", { n: official.number })}</Link>}
    {message && createPortal(<span className="official-feedback" role="status">{message}<Pressable aria-label={t("Close")} onClick={() => setMessage("")}>×</Pressable></span>, document.body)}
    {change && <ConfirmDialog title={change.id ? t("Set v{n} as official?", { n: change.number }) : t("Remove official designation?")}
      body={change.id && change.replaces !== undefined
        ? t("This replaces official v{n}. All version content and the latest version stay unchanged.", { n: change.replaces }) : t("All version content and the latest version stay unchanged.")}
      confirmLabel={t("Confirm")} onConfirm={() => apply(change)} onClose={() => setChange(undefined)} />}
  </div>;
}
