import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import { Chip } from "../design/chip";
import { useUi } from "../runtime";

export function artifactReferenceHref(slug: string, status?: ArtifactStatus) {
  const href = `/s/${encodeURIComponent(slug)}`;
  const target = status?.recommended;
  return target?.basis === "official" && target.slug === slug ? `${href}?${new URLSearchParams({ version: target.versionId })}` : href;
}

export function ArtifactStatusChip({ status, showOfficial = true }: { status?: ArtifactStatus; showOfficial?: boolean }) {
  const { t } = useUi();
  const state = status?.lifecycle.state;
  if (state === "superseded" || state === "retired" || status?.draft) {
    return <Chip tone="warning">{t(state === "superseded" ? "Superseded" : state === "retired" ? "Retired" : "Draft")}</Chip>;
  }
  return showOfficial && status?.official ? <Chip tone="success">{t("Official v{n}", { n: status.official.number })}</Chip> : null;
}
