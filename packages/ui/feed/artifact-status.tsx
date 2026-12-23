import type { ArtifactStatus } from "@reslope/contracts/artifact-status";
import { BadgeCheck } from "lucide-react";
import { cn } from "../cn";
import { Chip } from "../design/chip";
import { smallText } from "../design/overlay";
import { useUi } from "../runtime";

export function artifactReferenceHref(slug: string, status?: ArtifactStatus) {
  const href = `/s/${encodeURIComponent(slug)}`;
  const target = status?.recommended;
  return target?.basis === "official" && target.slug === slug ? `${href}?${new URLSearchParams({ version: target.versionId })}` : href;
}

/* The green check of an official version. Links and plain text share it. */
const officialClass = cn(smallText, "inline-flex flex-none items-center gap-0.5 rounded-sm font-medium whitespace-nowrap text-success [&>svg]:size-3.5");

export const officialLinkClass = cn(officialClass, "no-underline outline-ring hover:underline focus-visible:outline-2 focus-visible:outline-offset-1");

/** Official as a check and a number, for places where the word does not fit. */
export function OfficialMark({ status }: { status?: ArtifactStatus }) {
  const { t } = useUi();
  if (!status?.official || status.draft || status.lifecycle.state === "superseded" || status.lifecycle.state === "retired") return null;
  const { number: n } = status.official;
  const label = t("Official v{n}", { n });
  return <span role="img" className={officialClass} title={label} aria-label={label}><BadgeCheck aria-hidden="true" />{t("v{n}", { n })}</span>;
}

export function ArtifactStatusChip({ status, showOfficial = true }: { status?: ArtifactStatus; showOfficial?: boolean }) {
  const { t } = useUi();
  const state = status?.lifecycle.state;
  if (state === "superseded" || state === "retired" || status?.draft) {
    return <Chip tone="warning">{t(state === "superseded" ? "Superseded" : state === "retired" ? "Retired" : "Draft")}</Chip>;
  }
  return showOfficial && status?.official ? <Chip tone="success">{t("Official v{n}", { n: status.official.number })}</Chip> : null;
}
