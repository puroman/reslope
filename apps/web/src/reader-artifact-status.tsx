import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import { Banner, ButtonLink, Chip } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { Link } from "react-router";
import type { AnchorHTMLAttributes } from "react";

function ReaderLink({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <Link {...props} to={href} />;
}

export function ReaderArtifactStatus({ status, slug, versionId, shareToken }: {
  status?: ArtifactStatus; slug: string; versionId: string; shareToken?: string;
}) {
  const { t } = useUi();
  if (!status) return null;
  const { lifecycle, official, recommended } = status;
  const stale = lifecycle.state !== "active";
  const replacement = lifecycle.replacement;
  const officialQuery = official && new URLSearchParams({ version: official.versionId });
  const title = stale ? t(lifecycle.state === "superseded" ? "Superseded" : "Retired")
    : status.draft ? t("Draft")
    : official && versionId !== official.versionId ? t("Working or historical version")
    : shareToken && status.selected?.role === "other" ? t("Historical version") : null;
  if (!title) return official && versionId === official.versionId
    ? <div className="reader-artifact-status reader-artifact-official"><Chip tone="success">{t("Official v{n}", { n: official.number })}</Chip></div> : null;

  const replacementHref = replacement && `/s/${encodeURIComponent(replacement.slug)}${recommended?.basis === "replacement"
    ? `?${new URLSearchParams({ version: recommended.versionId })}` : ""}`;
  const officialHref = officialQuery && (shareToken ? `/v/${encodeURIComponent(shareToken)}` : `/s/${encodeURIComponent(slug)}`) + `?${officialQuery}`;
  const action = replacement && replacementHref
    ? <ButtonLink component={ReaderLink} href={replacementHref} variant="secondary" size="sm">{t("Open {artifact}", { artifact: replacement.title })}</ButtonLink>
    : !stale && official && officialHref && versionId !== official.versionId
      ? <ButtonLink component={ReaderLink} href={officialHref} variant="secondary" size="sm">{t("Open Official v{n}", { n: official.number })}</ButtonLink> : undefined;
  return <div className="reader-artifact-status"><Banner tone="warning" title={title} actions={action}>
    {lifecycle.reason || (lifecycle.state === "superseded" && !replacement ? t("Replacement unavailable") : null)}
  </Banner></div>;
}
